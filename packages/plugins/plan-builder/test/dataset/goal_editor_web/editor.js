/**
 * A stand-in goal editor's browser module, for the plan builder's tests.
 */

export function openGoalEditor(context) {
  return { goal: () => ({ text: context.side.textContent }), close: () => {} };
}
