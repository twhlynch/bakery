export const TODO_ENTRY = "bakery.todos";
export const TODO_STATUSES = ["pending", "progress", "completed"] as const;
export const TODO_ACTIONS = ["create", "update", "list", "get", "delete", "clear"] as const;

export type TodoStatus = (typeof TODO_STATUSES)[number];

export interface Todo {
	id: string;
	title: string;
	description?: string;
	status: TodoStatus;
}

export interface TodoState {
	tasks: Todo[];
	nextId: number;
}

export interface TodoInput {
	action: (typeof TODO_ACTIONS)[number];
	id?: string;
	title?: string;
	description?: string;
	status?: TodoStatus;
}

export type TodoValue = Todo | Todo[] | { deleted: string } | { cleared: number };

export interface TodoChange {
	state: TodoState;
	value: TodoValue;
	changed: boolean;
}

export function emptyState(): TodoState {
	return { tasks: [], nextId: 0 };
}

function requireTitle(title: string | undefined): string {
	const text = title?.trim();
	if (!text) throw new Error("A non-empty title is required.");
	return text;
}

function findTask(state: TodoState, id: string | undefined): Todo {
	if (!id) throw new Error("A task ID is required.");

	const task = state.tasks.find((task) => task.id === id.toLowerCase());
	if (!task) throw new Error(`Task ${id} not found.`);
	return task;
}

export function applyAction(state: TodoState, input: TodoInput): TodoChange {
	switch (input.action) {
		case "create": {
			const task: Todo = {
				id: state.nextId.toString(16).padStart(2, "0"),
				title: requireTitle(input.title),
				status: input.status ?? "pending",
			};
			const description = input.description?.trim();
			if (description) task.description = description;

			return {
				state: { tasks: [...state.tasks, task], nextId: state.nextId + 1 },
				value: task,
				changed: true,
			};
		}
		case "update": {
			const existing = findTask(state, input.id);
			if (input.title === undefined && input.description === undefined && input.status === undefined) {
				throw new Error("Provide a title, description, or status to update.");
			}

			const task = { ...existing };
			if (input.title !== undefined) task.title = requireTitle(input.title);
			if (input.status !== undefined) task.status = input.status;

			if (input.description !== undefined) {
				const description = input.description.trim();
				if (description) {
					task.description = description;
				} else {
					delete task.description;
				}
			}

			return {
				state: { ...state, tasks: state.tasks.map((item) => (item.id === task.id ? task : item)) },
				value: task,
				changed: true,
			};
		}
		case "list":
			return { state, value: state.tasks, changed: false };

		case "get":
			return { state, value: findTask(state, input.id), changed: false };

		case "delete": {
			const task = findTask(state, input.id);
			return {
				state: { ...state, tasks: state.tasks.filter((item) => item.id !== task.id) },
				value: { deleted: task.id },
				changed: true,
			};
		}
		case "clear":
			// Never reuse deleted IDs: old tool references must not target new tasks.
			return {
				state: { ...state, tasks: [] },
				value: { cleared: state.tasks.length },
				changed: state.tasks.length > 0,
			};
	}
}
