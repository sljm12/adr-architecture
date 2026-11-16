import { GraphTransaction, type CollectionTransactionContext } from '../persistence/graph-transaction';
import type { DiagramRepositoryLike } from '../persistence/diagram-repository';
import type { AdrRepositoryLike } from '../persistence/adr-repository';
import { ChatDiagramService } from './chat-diagram-service';
import { ApiConflictError } from '../api/errors';

/** Capture precondition, response body and ETag in the same coordinated transaction. */
export async function savedResponse<T>(diagrams: DiagramRepositoryLike, adrs: AdrRepositoryLike | undefined,
  diagramId: string | undefined, ifMatch: string | undefined,
  action: (context: CollectionTransactionContext) => Promise<T>, target: (result: T) => string) {
  return new GraphTransaction(diagrams, adrs).runCollection(async context => {
    const chat = new ChatDiagramService(context.diagrams, context.adrs);
    if (ifMatch !== undefined && diagramId) {
      const before = await chat.readSavedState(diagramId);
      if (ifMatch !== `"${before.stateToken}"`) throw new ApiConflictError('Saved content changed. Your draft is preserved; reload and reconcile before saving again.', 'STATE_CONFLICT');
    }
    const result = await action(context);
    const after = await chat.readSavedState(target(result));
    return { result, etag: `"${after.stateToken}"` };
  });
}
