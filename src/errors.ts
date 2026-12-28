import { formatIssues, type SekiError } from "./core.ts";

export interface FlatError {
  formErrors: string[];
  fieldErrors: Record<string, string[]>;
}

/** Groups messages by top-level key. Suits flat forms. */
export function flattenError(error: SekiError): FlatError {
  const formErrors: string[] = [];
  const fields = new Map<string, string[]>();
  for (const { path, message } of error.issues) {
    if (path.length === 0) {
      formErrors.push(message);
      continue;
    }
    const key = String(path[0]);
    const messages = fields.get(key);
    if (messages) messages.push(message);
    else fields.set(key, [message]);
  }
  return { formErrors, fieldErrors: Object.fromEntries(fields) };
}

export interface ErrorTree {
  errors: string[];
  properties?: Record<string, ErrorTree>;
  items?: (ErrorTree | undefined)[];
}

/** Nests messages in the shape of the input. */
export function treeifyError(error: SekiError): ErrorTree {
  const root: ErrorTree = { errors: [] };
  for (const { path, message } of error.issues) {
    let node = root;
    for (const key of path) {
      let next: ErrorTree | undefined;
      if (typeof key === "number") {
        node.items ??= [];
        next = node.items[key] ??= { errors: [] };
      } else {
        // No prototype: keys come from the input.
        node.properties ??= Object.create(null) as Record<string, ErrorTree>;
        next = node.properties[String(key)] ??= { errors: [] };
      }
      node = next;
    }
    node.errors.push(message);
  }
  return root;
}

/** Formats every issue as readable text. */
export function prettifyError(error: SekiError): string {
  return formatIssues(error.issues);
}
