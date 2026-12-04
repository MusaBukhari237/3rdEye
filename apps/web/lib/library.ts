// Library view logic.
import type { LibraryItem, LibraryTreeNode } from "@thirdeye/contract";

export const UNSORTED = "Unsorted";

export const isActive = (item: LibraryItem) => item.status !== "done" && item.status !== "failed";

export interface Branch {
  department: string;
  count: number;
  categories: { category: string; topics: { topic: string; items: LibraryItem[] }[] }[];
}

/**
 * Department → Category → Topic with the finished items under each topic. Follows the order of
 * /library/tree and adds any path an item has that the tree lacks, so nothing is hidden.
 */
export function browseTree(tree: LibraryTreeNode[], items: LibraryItem[]): Branch[] {
  const departments = new Map<string, Map<string, Map<string, LibraryItem[]>>>();
  const topicList = (department: string, category: string, topic: string) => {
    const categories = departments.get(department) ?? new Map<string, Map<string, LibraryItem[]>>();
    departments.set(department, categories);
    const topics = categories.get(category) ?? new Map<string, LibraryItem[]>();
    categories.set(category, topics);
    const list = topics.get(topic) ?? [];
    topics.set(topic, list);
    return list;
  };

  for (const node of tree) {
    for (const { category, topics } of node.categories) {
      for (const topic of topics) topicList(node.department, category, topic);
    }
  }
  for (const item of items) {
    if (item.status !== "done") continue;
    topicList(item.department || UNSORTED, item.category, item.topic).push(item);
  }

  return [...departments]
    .map(([department, categories]) => {
      const branches = [...categories]
        .map(([category, topics]) => ({
          category,
          topics: [...topics].map(([topic, list]) => ({ topic, items: list })).filter((t) => t.items.length > 0),
        }))
        .filter((c) => c.topics.length > 0);
      const count = branches.reduce((sum, c) => sum + c.topics.reduce((n, t) => n + t.items.length, 0), 0);
      return { department, count, categories: branches };
    })
    .filter((branch) => branch.count > 0);
}
