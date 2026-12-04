"use client";

import type { Todo } from "@thirdeye/contract";
import { useEffect, useRef } from "react";
import { projectsOf } from "@/lib/todos";
import { useToast } from "../Toast";
import { TodoSheet } from "./TodoSheet";

/** Opens the sheet for the to-do named in the URL. */
export function SelectedTodo({
  id,
  todos,
  validating,
  onClose,
}: {
  id: string | null;
  todos: Todo[] | undefined;
  validating: boolean;
  onClose: () => void;
}) {
  const toast = useToast();
  const todo = id ? todos?.find((t) => t.id === id) : undefined;
  // Remembered so that deleting the open to-do is not reported as "missing".
  const shown = useRef<string | null>(null);
  if (todo) shown.current = todo.id;
  const missing = !!id && !!todos && !validating && !todo && shown.current !== id;

  useEffect(() => {
    if (!missing) return;
    toast({ message: "That to-do no longer exists." });
    onClose();
  }, [missing, onClose, toast]);

  if (!todo) return null;
  return <TodoSheet key={todo.id} todo={todo} projects={projectsOf(todos ?? [])} onClose={onClose} />;
}
