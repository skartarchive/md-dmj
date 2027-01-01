async function fetchBlockChildren(blockId, headers) {
  let blocks = [];
  let hasMore = true;
  let startCursor = undefined;

  while (hasMore) {
    const url = new URL(`https://api.notion.com/v1/blocks/${blockId}/children`);
    url.searchParams.set("page_size", "100");
    if (startCursor) url.searchParams.set("start_cursor", startCursor);

    const res = await fetch(url.toString(), { headers });
    if (!res.ok) {
      const errText = await res.text();
      throw new Error(`Notion blocks error (${res.status}): ${errText}`);
    }

    const data = await res.json();
    blocks = blocks.concat(data.results || []);
    hasMore = Boolean(data.has_more);
    startCursor = data.next_cursor;
  }

  return blocks;
}

function parseRichText(richTextArr) {
  return (richTextArr || []).map((rt) => ({
    text: rt.plain_text || "",
    href: rt.href || rt.text?.link?.url || null,
    bold: Boolean(rt.annotations?.bold),
    italic: Boolean(rt.annotations?.italic),
    code: Boolean(rt.annotations?.code),
  }));
}

async function parseBlocksRecursive(blocks, headers, depth = 0) {
  if (depth > 5) return [];
  const parsed = [];

  for (const b of blocks) {
    if (b.type === "child_database" || b.type === "child_page") continue;

    if (b.type === "synced_block") {
      const sourceId = b.synced_block?.synced_from?.block_id || b.id;
      try {
        const syncedChildren = await fetchBlockChildren(sourceId, headers);
        const nested = await parseBlocksRecursive(syncedChildren, headers, depth + 1);
        parsed.push(...nested);
      } catch {}
      continue;
    }

    if (b.type === "column_list") {
      const colBlocks = await fetchBlockChildren(b.id, headers);
      const columns = [];
      for (const col of colBlocks) {
        if (col.type === "column") {
          const innerBlocks = await fetchBlockChildren(col.id, headers);
          const colContent = await parseBlocksRecursive(innerBlocks, headers, depth + 1);
          columns.push(colContent);
        }
      }
      parsed.push({ type: "column_list", columns });
      continue;
    }

    const payload = b[b.type] || {};
    const richText = parseRichText(payload.rich_text);
    const imageUrl =
      b.type === "image"
        ? b.image?.type === "external"
          ? b.image.external.url
          : b.image?.file?.url || ""
        : "";

    parsed.push({ type: b.type, richText, imageUrl });

    if (b.has_children) {
      const children = await fetchBlockChildren(b.id, headers);
      const nested = await parseBlocksRecursive(children, headers, depth + 1);
      parsed.push(...nested);
    }
  }

  return parsed;
}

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
    const topBlocks = await fetchBlockChildren(pageId, headers);
    const parsed = await parseBlocksRecursive(topBlocks, headers);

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
