/**
 * Features that are built but not shown yet. Flip one to `true` to show it everywhere it appears.
 *
 * calling: the AI calling agent (sidebar, Settings → AI calling, its Automation task, /calling). Hidden on
 * 2026-10-13 for the Digital Marketing AI Agent demo and shown again on 2026-10-14 for its pilot. Calling
 * stays off by default (the Automation task), so showing it starts nothing.
 */
export const FEATURES = {
  calling: true,
};

/** Automation tasks that belong to a hidden feature. */
const TASK_FEATURE = { calling: 'calling' };

export const taskShown = (task) => !TASK_FEATURE[task.id] || FEATURES[TASK_FEATURE[task.id]];
