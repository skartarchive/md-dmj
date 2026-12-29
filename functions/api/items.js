export async function onRequestGet({ env }) {
  const token = env.NOTION_TOKEN;
  const databaseId = env.NOTION_DATABASE_ID;

  if (!token || !databaseId) {
    return new Response(
      JSON.stringify({
        error: "Missing NOTION_TOKEN or NOTION_DATABASE_ID environment variable.",
      }),
      { status: 500, headers: { "Content-Type": "application/json" } }
    );
  }

  const headers = {
    Authorization: `Bearer ${token}`,
    "Notion-Version": "2022-06-28",
    "Content-Type": "application/json",
  };

  try {
    let allResults = [];
    let hasMore = true;
    let startCursor = undefined;

    while (hasMore) {
      const body = { page_size: 100 };
      if (startCursor) body.start_cursor = startCursor;

      const res = await fetch(
        "https://api.notion.com/v1/databases/" + databaseId + "/query",
        {
          method: "POST",
          headers,
          body: JSON.stringify(body),
        }
      );

      if (!res.ok) {
        const errText = await res.text();
        return new Response(
          JSON.stringify({ error: `Notion API error (${res.status}): ${errText}` }),
          { status: res.status, headers: { "Content-Type": "application/json" } }
        );
      }

      const data = await res.json();
      allResults = allResults.concat(data.results || []);
      hasMore = Boolean(data.has_more);
      startCursor = data.next_cursor;
    }

    const items = allResults
      .filter((page) => {
        const p = page.properties || {};
        const subItems = p["Sub-item"]?.relation || [];
        return subItems.length === 0;
      })
      .map((page) => {
        const p = page.properties || {};

        const mdName =
          (p["MD Name"]?.title || []).map((t) => t.plain_text).join("").trim() || "";
        const altName =
          (p["Alt Name"]?.rich_text || []).map((t) => t.plain_text).join("").trim() || "";
        const collection = (p["Collection"]?.multi_select || []).map((o) => o.name);
        const characters = (p["Characters"]?.multi_select || []).map((o) => o.name);
        const types = (p["Type"]?.multi_select || []).map((o) => o.name);
        const img1 = (p["IMG1"]?.url || "").trim();
        const img2 = (p["IMG2"]?.url || "").trim();
        const date = p["Date"]?.date?.start || "";
        const country = p["Country"]?.select?.name || "";
        const link = (p["Link"]?.url || "").trim();

        return {
          id: page.id,
          mdName,
          altName,
          collection,
          characters,
          types,
          img1,
          img2,
          date,
          country,
          link,
        };
      });

    return new Response(JSON.stringify({ items }), {
      headers: {
        "Content-Type": "application/json",
        "Cache-Control": "public, max-age=60",
      },
    });
  } catch (err) {
    return new Response(
      JSON.stringify({ error: err.message || "Unexpected server error." }),
      { status: 500, headers: { "Content-Type": "application/json" } }
    );
  }
}
