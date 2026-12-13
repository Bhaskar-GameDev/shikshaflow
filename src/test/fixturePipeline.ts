import { parseLocalTurn } from '../agent/followUp';
import { buildParserContext, runPipeline, type PipelineInput } from '../agent/pipeline';
import { detectRegisterQuery } from '../agent/query';

/** Supply deterministic intents for planner/commit tests without calling a live model. */
export function fixturePipeline(input: PipelineInput) {
  if (input.geminiKey || input.groqKey) return runPipeline(input);
  return runPipeline(input, async (request, schema) => {
    const context = buildParserContext(request.workbook, schema);
    const intent = parseLocalTurn(request.transcript, context, !!request.context?.pending?.length, request.pendingIntent);
    intent.query = detectRegisterQuery(request.transcript, request.now ?? new Date(), request.context?.date);
    return { intent, source: 'local', notice: null };
  });
}
