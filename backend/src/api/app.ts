import Fastify from 'fastify';
import { DiagramRepository, type DiagramRepositoryLike } from '../persistence/diagram-repository';
import { AdrRepository, type AdrRepositoryLike } from '../persistence/adr-repository';
import { registerExportRoutes } from './export-routes';
import { ExportService } from '../services/export-service';
import { HtmlExportSourceService } from '../services/html-export-source';
import { DiagramService } from '../services/diagram-service';
import { registerRecoveryRoutes } from './recovery-routes';
import { registerDiagramRoutes } from './diagram-routes';
import { registerAdrRoutes } from './adr-routes';
import { AdrService } from '../services/adr-service';
import { registerContainerDiagramRoutes } from './container-diagram-routes';
import { registerComponentDiagramRoutes } from './component-diagram-routes';
import { registerArchiveRoutes } from './archive-routes';
import { ArchiveService } from '../services/archive-service';
import { ChatDiagramService } from '../services/chat-diagram-service';
import { registerChatDiagramRoutes } from './chat-diagram-routes';

export function buildApp(repository: DiagramRepositoryLike = new DiagramRepository(), adrRepository: AdrRepositoryLike = new AdrRepository()) {
  const app = Fastify({ logger: false });
  const service = new DiagramService(repository, adrRepository);
  const adrService = new AdrService(adrRepository, repository);
  registerChatDiagramRoutes(app, new ChatDiagramService(repository, adrRepository));

  app.get('/health', async () => ({ ok: true }));
  registerDiagramRoutes(app, repository, service);
  registerContainerDiagramRoutes(app, repository, service);
  registerComponentDiagramRoutes(app, service);
  registerAdrRoutes(app, adrService);
  registerRecoveryRoutes(app, repository, service);
  registerArchiveRoutes(app, new ArchiveService(repository, adrRepository));
  registerExportRoutes(app, new ExportService(repository), new HtmlExportSourceService(repository, adrRepository));
  return app;
}
