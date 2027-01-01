export async function onRequestGet({ env, params }) {
  const token = env.NOTION_TOKEN;
  const pageId = params.id;

  if (!token || !pageId) {
    return new Response(
      JSON.stringify({ error: "Missing NOTION_TOKEN or page ID." }),
      { status: 400, headers: { "Content-Type": "application/json" } }
    );
  }

  const headers = {
    Authorization: `Bearer ${token}`,
    "Notion-Version": "2022-06-28",
  };

  try {
    let blocks = [];
    let hasMore = true;
    let startCursor = undefined;

    while (hasMore) {
      const url = new URL(`https://api.notion.com/v1/blocks/${pageId}/children`);
      url.searchParams.set("page_size", "100");
      if (startCursor) url.searchParams.set("start_cursor", startCursor);

      const res = await fetch(url.toString(), { headers });
      if (!res.ok) {
        const errText = await res.text();
        return new Response(
          JSON.stringify({ error: `Notion blocks error (${res.status}): ${errText}` }),
          { status: res.status, headers: { "Content-Type": "application/json" } }
        );
      }

      const data = await res.json();
      blocks = blocks.concat(data.results || []);
      hasMore = Boolean(data.has_more);
      startCursor = data.next_cursor;
    }

    const parsed = [];
    for (const b of blocks) {
      if (b.type === "child_database") continue;

      const payload = b[b.type] || {};
      const richText = (payload.rich_text || []).map((rt) => ({
        text: rt.plain_text || "",
        href: rt.href || rt.text?.link?.url || null,
        bold: Boolean(rt.annotations?.bold),
        italic: Boolean(rt.annotations?.italic),
        code: Boolean(rt.annotations?.code),
      }));
      const imageUrl =
        b.type === "image"
          ? b.image?.type === "external"
            ? b.image.external.url
            : b.image?.file?.url || ""
          : "";

      parsed.push({ type: b.type, richText, imageUrl });
    }

    return new Response(JSON.stringify({ blocks: parsed }), {
      headers: {
        "Content-Type": "application/json",
        "Cache-Control": "no-store",
      },
    });
  } catch (err) {
    return new Response(
      JSON.stringify({ error: err.message || "Unexpected error loading content." }),
      { status: 500, headers: { "Content-Type": "application/json" } }
    );
  }
}
