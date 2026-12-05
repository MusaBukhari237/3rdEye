import Ajv from "ajv";
import schema from "./tool.schema.json" with { type: "json" };

const validate = new Ajv({ strict: false, ownProperties: true }).compile(schema);

export function isToolPath(value) {
  return typeof value === "string" && value.length <= 240 &&
    value.split("/").every((part) => /^[\w.-]+$/.test(part) && !part.startsWith(".") &&
      !part.endsWith(".") && !/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part));
}

export function readManifest(value) {
  if (!validate(value)) {
    const error = validate.errors[0];
    throw new Error(`Check tool.json at ${error.instancePath || "/"}: ${error.message}.`);
  }
  const paths = [value.page?.entry, value.setup?.entry, value.server, value.cover,
    ...(value.widgets ?? []).map((widget) => widget.entry), ...(value.screenshots ?? []),
    ...(value.icon.includes(".") ? [value.icon] : [])];
  for (const file of paths) {
    if (file !== undefined && !isToolPath(file)) throw new Error("Use a file path inside the tool folder in tool.json.");
  }
  for (const field of ["settings", "commands", "widgets"]) {
    const names = (value[field] ?? []).map((item) => field === "settings" ? item.key : item.id);
    if (new Set(names).size !== names.length) throw new Error(`Use a different name for each item in ${field}.`);
  }
  for (const setting of value.settings ?? []) {
    if (setting.type === "secret" && setting.default !== undefined) throw new Error("Ask for secret settings on the set-up screen.");
    if (setting.type === "choice" && !setting.options?.length) throw new Error(`Add options for ${setting.key}.`);
  }
  return value;
}
