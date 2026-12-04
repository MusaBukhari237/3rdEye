/** "contains" pattern for LIKE ... ESCAPE '\', with the user's own wildcards taken literally. */
export const likePattern = (query: string) => `%${query.replace(/[\\%_]/g, "\\$&")}%`;
