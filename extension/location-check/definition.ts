export const locationAppId = 'location-check';

const prerequisites = {
  'find-covers': [],
  'read-images': ['find-covers'],
  'open-chat': [],
  'build-prompt': [],
  'prepare-chat': ['read-images', 'open-chat', 'build-prompt'],
  submit: ['prepare-chat'],
  'collect-reply': ['submit'],
} as const;

export type WorkflowStep = keyof typeof prerequisites;
const viewKeys = ['title', 'placesLabel', 'consent', 'startLabel', 'resultsLabel'] as const;

export type LocationDefinition = {
  schemaVersion: 1;
  view: Record<(typeof viewKeys)[number], string>;
  workflow: { start: WorkflowStep[]; recover: 'collect-reply'; stableReplyReads: number };
};

export function readLocationDefinition(source: string): LocationDefinition {
  const value = JSON.parse(source);
  const workflow = value?.workflow;
  if (value?.schemaVersion !== 1 || !viewKeys.every(key => typeof value.view?.[key] === 'string'
      && value.view[key].trim() && value.view[key].length <= 160)
    || workflow?.recover !== 'collect-reply' || !Number.isInteger(workflow.stableReplyReads)
    || workflow.stableReplyReads < 3 || workflow.stableReplyReads > 8
    || !Array.isArray(workflow.start) || workflow.start.length !== Object.keys(prerequisites).length) {
    throw new Error('地点核验应用的界面描述或流程无效。');
  }
  const seen = new Set<WorkflowStep>();
  for (const entry of workflow.start) {
    if (typeof entry !== 'string' || !Object.hasOwn(prerequisites, entry)) throw new Error('地点核验流程包含未知动作。');
    const step = entry as WorkflowStep;
    if (seen.has(step)
      || !prerequisites[step].every(required => seen.has(required))) throw new Error('地点核验流程的动作顺序无效。');
    seen.add(step);
  }
  return value;
}
