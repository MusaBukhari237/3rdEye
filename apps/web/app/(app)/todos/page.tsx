import type { Metadata } from "next";
import { Suspense } from "react";
import { TodosView } from "./TodosView";

export const metadata: Metadata = { title: "To-dos" };

export default function TodosPage() {
  return (
    <Suspense>
      <TodosView />
    </Suspense>
  );
}
