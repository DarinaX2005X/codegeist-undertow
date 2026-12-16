// Case screens plugged into the shell: the builder over its area, the list of cases, one case with its check after.
import type { RouteDef } from '../shell/routes';
import { BuildCase } from './BuildCase';
import { CaseScreen } from './CaseScreen';
import { CasesScreen } from './CasesScreen';

export const routes: RouteDef[] = [
  { path: '/area/:areaId/case', backdrop: '/area/:areaId', render: ({ params }) => <BuildCase key={params.areaId} areaId={params.areaId ?? ''} /> },
  { path: '/cases', render: () => <CasesScreen /> },
  { path: '/cases/:caseId', render: ({ params }) => <CaseScreen key={params.caseId} caseId={params.caseId ?? ''} /> },
];
