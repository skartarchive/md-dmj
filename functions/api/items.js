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

function extractCollection(prop) {
  if (!prop) return [];
  if (prop.type === "multi_select") {
    return (prop.multi_select || []).map((o) => o.name).filter(Boolean);
  }
  if (prop.type === "formula" && prop.formula) {
    const ft = prop.formula.type;
    const val = prop.formula[ft];
    if (val === null || val === undefined) return [];
    return String(val)
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
  }
  if (prop.type === "rich_text") {
    const raw = (prop.rich_text || []).map((t) => t.plain_text).join("");
    return raw
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
  }
  return [];
}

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
        `https://api.notion.com/v1/databases/${databaseId}/query`,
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
      .map((page) => {
        const p = page.properties || {};

        const subItems = p["Sub-item"]?.relation || [];
        const hasSubItems = subItems.length > 0;
        const category = (p["Category"]?.select?.name || "").trim();

        const isMdTab = category === "" && !hasSubItems;
        const isBatchTab = category.toLowerCase() === "batch";

        if (!isMdTab && !isBatchTab) return null;

        const mdName =
          (p["MD Name"]?.title || []).map((t) => t.plain_text).join("").trim() || "";
        const altName =
          (p["Alt Name"]?.rich_text || []).map((t) => t.plain_text).join("").trim() || "";
        const collection = extractCollection(p["Collection"]);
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
          tab: isBatchTab ? "Batch" : "MD",
          category,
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
      })
      .filter(Boolean);

    return new Response(JSON.stringify({ items }), {
      headers: {
        "Content-Type": "application/json",
        "Cache-Control": "no-store",
      },
    });
  } catch (err) {
    return new Response(
      JSON.stringify({ error: err.message || "Unexpected server error." }),
      { status: 500, headers: { "Content-Type": "application/json" } }
    );
  }
}
