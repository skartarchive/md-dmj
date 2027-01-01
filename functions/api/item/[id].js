function extractImageUrl(prop) {
  if (!prop) return "";
  if (prop.type === "url") return (prop.url || "").trim();
  if (prop.type === "files" && Array.isArray(prop.files) && prop.files.length > 0) {
    const f = prop.files[0];
    if (f.type === "external") return (f.external?.url || "").trim();
    if (f.type === "file") return (f.file?.url || "").trim();
  }
  return "";
}

function extractCode(prop) {
  if (!prop) return "";
  if (prop.type === "rich_text") {
    return (prop.rich_text || []).map((t) => t.plain_text).join("").trim();
  }
  if (prop.type === "title") {
    return (prop.title || []).map((t) => t.plain_text).join("").trim();
  }
  if (prop.type === "number" && prop.number !== null && prop.number !== undefined) {
    return String(prop.number);
  }
  if (prop.type === "select") {
    return (prop.select?.name || "").trim();
  }
  if (prop.type === "unique_id" && prop.unique_id) {
    const prefix = prop.unique_id.prefix ? `${prop.unique_id.prefix}-` : "";
    return prop.unique_id.number != null ? `${prefix}${prop.unique_id.number}` : "";
  }
  if (prop.type === "formula" && prop.formula) {
    const ft = prop.formula.type;
    const val = prop.formula[ft];
    return val != null ? String(val).trim() : "";
  }
  return "";
}

function mapNotionPage(page) {
  const p = page.properties || {};
  const mdName =
    (p["MD Name"]?.title || []).map((t) => t.plain_text).join("").trim() || "";
  const altName =
    (p["Alt Name"]?.rich_text || []).map((t) => t.plain_text).join("").trim() || "";
  const collection = (p["Collection"]?.formula?.string || "").split(",").map((s) => s.trim()).filter(Boolean);
  const characters = (p["Characters"]?.multi_select || []).map((o) => o.name);
  const type = (p["Type"]?.multi_select || []).map((o) => o.name);
  const img1 = extractImageUrl(p["IMG1"]);
  const img2 = extractImageUrl(p["IMG2"]);
  const date = p["Date"]?.date?.start || "";
  const code = extractCode(p["Code"]);
  const country = p["Country"]?.select?.name || "";
  const link = (p["Link"]?.url || "").trim();

  return {
    id: page.id,
    mdName,
    altName,
    collection,
    characters,
    type,
    img1,
    img2,
    date,
    code,
    country,
    link,
    createdTime: page.created_time || "",
    lastEditedTime: page.last_edited_time || "",
  };
}

async function fetchLinkedDatabaseGalleries(block, headers) {
  const blockTitle = (block.child_database?.title || "").trim();
  const viewsUrl = new URL("https://api.notion.com/v1/views");
  viewsUrl.searchParams.set("database_id", block.id);

  const viewsRes = await fetch(viewsUrl.toString(), { headers });
  if (!viewsRes.ok) return [];
  const viewsData = await viewsRes.json();
  const views = viewsData.results || [];
  if (!views.length) return [];

  const galleries = [];

  for (const viewRef of views) {
    const viewId = viewRef.id;
    if (!viewId) continue;

    let viewName = (viewRef.name || "").trim();
    const detailRes = await fetch(`https://api.notion.com/v1/views/${viewId}`, { headers });
    if (detailRes.ok) {
      const detail = await detailRes.json();
      if (detail.name) viewName = String(detail.name).trim();
    }

    const createQueryRes = await fetch(
      `https://api.notion.com/v1/views/${viewId}/queries`,
      {
        method: "POST",
        headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify({ page_size: 100 }),
      }
    );
    if (!createQueryRes.ok) continue;

    const queryMeta = await createQueryRes.json();
    const queryId = queryMeta.id;
    let rawResults = Array.isArray(queryMeta.results) ? [...queryMeta.results] : [];
    let hasMore = Boolean(queryMeta.has_more);
    let startCursor = queryMeta.next_cursor;

    if (queryId && (rawResults.length === 0 || hasMore)) {
      if (rawResults.length === 0) startCursor = undefined;
      let keepFetching = true;
      while (keepFetching) {
        const resultUrl = new URL(
          `https://api.notion.com/v1/views/${viewId}/queries/${queryId}`
        );
        resultUrl.searchParams.set("page_size", "100");
        if (startCursor) resultUrl.searchParams.set("start_cursor", startCursor);

        const qRes = await fetch(resultUrl.toString(), { headers });
        if (!qRes.ok) break;
        const qData = await qRes.json();
        rawResults = rawResults.concat(qData.results || []);
        hasMore = Boolean(qData.has_more);
        startCursor = qData.next_cursor;
        keepFetching = hasMore && Boolean(startCursor);
      }
    }

    const items = [];
    const seen = new Set();

    for (const entry of rawResults) {
      let pageObj = entry;
      if (entry && !entry.properties && entry.id) {
        const pRes = await fetch(`https://api.notion.com/v1/pages/${entry.id}`, { headers });
        if (pRes.ok) pageObj = await pRes.json();
      }
      if (!pageObj || !pageObj.id || !pageObj.properties || seen.has(pageObj.id)) continue;
      seen.add(pageObj.id);
      items.push(mapNotionPage(pageObj));
    }

    const title = blockTitle || viewName || "Linked Database";
    galleries.push({ title, items });
  }

  return galleries;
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
    "Notion-Version": "2026-12-01",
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
      if (b.type === "child_database") {
        try {
          const galleries = await fetchLinkedDatabaseGalleries(b, headers);
          for (const g of galleries) {
            parsed.push({
              type: "linked_gallery",
              title: g.title,
              items: g.items,
            });
          }
        } catch {}
        continue;
      }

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
