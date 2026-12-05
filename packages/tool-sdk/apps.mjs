// Workers receive JSON from Apps. Only named actions chosen by tool code are sent back.
export function appObject(value) {
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
}

function parseText(value) {
  if (typeof value !== "string") return value;
  try { return JSON.parse(value); }
  catch { return value; }
}

export function appPayload(result) {
  let current = result;
  for (let i = 0; i < 10; i++) {
    const row = appObject(current);
    if (row.isError || row.successful === false || row.success === false || row.result_type === "failed" || row.error) {
      throw new Error("The connected app could not finish. Check its access in Settings.");
    }
    if (row.structuredContent != null) current = row.structuredContent;
    else if (Array.isArray(row.content) && row.content.every((item) => item?.type)) {
      const block = row.content.find((entry) => entry?.type === "text");
      current = parseText(block?.text ?? "");
    } else if (Array.isArray(row.results) && row.results.length) current = row.results[0];
    else if (row.response !== undefined && (typeof row.tool_slug === "string" || Object.keys(row).length <= 5)) current = row.response;
    else if (row.data !== undefined && (Object.keys(row).length <= 3 || "successful" in row || "error" in row || "result_type" in row)) current = row.data;
    else return current;
  }
  return current;
}

const normalized = (name) => name.toLowerCase().replace(/[^a-z0-9_]/g, "");

export async function appWays(ctx, providers, used = [], refresh) {
  let links = await ctx.apps.list(refresh);
  if (!refresh) {
    for (const link of links) {
      if (link.type !== "composio" || link.status !== "ready" ||
          providers.every((provider) => link.inside.some((part) => normalized(part.id) === provider.id &&
            (!provider.multiple || !part.connected || part.accounts !== undefined)))) continue;
      links = await ctx.apps.list(link.id).catch(() => links);
    }
  }
  const found = [];
  for (const link of links) {
    if (link.type === "composio") {
      for (const part of link.inside) {
        const provider = providers.find((item) => item.id === normalized(part.id));
        if (!provider) continue;
        const id = link.id + "/" + provider.id;
        const way = { id, app: link.id, service: provider.id, toolkit: true, name: part.name || provider.name,
          logo: provider.logo, through: link.name, account: part.account ?? "", ready: part.connected && link.status === "ready" };
        const accounts = provider.multiple && way.ready ? part.accounts ?? [] : [];
        if (accounts.length) {
          if (accounts.length === 1 && used.includes(id)) continue;
          for (const account of accounts) {
            const key = id + "/" + account.id;
            if (!used.includes(key)) found.push({ ...way, id: key, accountId: account.id, account: account.label });
          }
        } else if (!used.includes(id)) found.push(way);
      }
    } else {
      const provider = providers.find((item) => [item.id, ...item.aliases ?? []].some((name) =>
        [link.type, link.logo, link.name].some((original) => typeof original === "string" && normalized(original) === normalized(name))));
      if (!provider) continue;
      const id = link.id + "/" + provider.id;
      if (used.includes(id)) continue;
      found.push({ id, app: link.id, service: provider.id, toolkit: false, name: link.name || provider.name,
        logo: provider.logo, through: link.name, account: link.account, ready: link.status === "ready" });
    }
  }
  return [...new Map(found.map((way) => [way.id, way])).values()];
}

export async function chooseWay(ctx, providers, id) {
  if (typeof id !== "string" || id.length > 205) throw new Error("Choose a connected account.");
  let way = (await appWays(ctx, providers)).find((way) => way.id === id);
  if (!way) throw new Error("This account is no longer available in Settings.");
  if (!way.ready) {
    way = (await appWays(ctx, providers, [], way.app)).find((item) => item.id === id) ?? way;
    if (!way.ready) return way.toolkit ? ctx.apps.connect(way.app, way.service) : { sign_in: "/settings#apps" };
  }
  return way;
}

const schemas = new Map();
const compactKey = (value) => value.toLowerCase().replace(/[^a-z0-9]/g, "");
function fieldsIn(payload, slug, depth = 0) {
  if (depth > 6) return [];
  const row = appObject(parseText(payload));
  const schema = appObject(parseText(row.input_schema ?? row.inputSchema ?? row.parameters));
  if ((row.tool_slug === undefined || row.tool_slug === slug) && schema.properties) return Object.keys(appObject(schema.properties));
  for (const value of Array.isArray(payload) ? payload.slice(0, 60) : Object.values(row).slice(0, 60)) {
    if (!value || typeof value !== "object") continue;
    const fields = fieldsIn(value, slug, depth + 1);
    if (fields.length) return fields;
  }
  return [];
}

async function appArguments(ctx, way, slug, input) {
  const key = way.app + "/" + slug;
  let schema = schemas.get(key);
  if (!schema) {
    schema = ctx.apps.use(way.app, "COMPOSIO_GET_TOOL_SCHEMAS", { tool_slugs: [slug] })
      .then((value) => fieldsIn(appPayload(value), slug)).catch(() => []);
    if (schemas.size >= 48) schemas.clear();
    schemas.set(key, schema);
  }
  const fields = await schema;
  if (!fields.length) return input;
  return Object.fromEntries(Object.entries(input).flatMap(([name, value]) => {
    const field = fields.find((candidate) => compactKey(candidate) === compactKey(name))
      ?? (compactKey(name) === "calendarid" ? fields.find((candidate) => compactKey(candidate) === "composioreplacedcalendarid") : undefined);
    return field ? [[field, value]] : [];
  }));
}

export async function useWay(ctx, way, slug, input, direct = slug, adapt = false) {
  if (way.toolkit) return appPayload(await ctx.apps.use(way.app, "COMPOSIO_MULTI_EXECUTE_TOOL", {
    tools: [{ tool_slug: slug, arguments: adapt ? await appArguments(ctx, way, slug, input) : input,
      ...(way.accountId ? { account: way.accountId } : {}) }], sync_response_to_workbench: false,
  }));
  return appPayload(await ctx.apps.use(way.app, direct, input));
}
