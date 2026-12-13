/*
  Undertow kit. Import from the Forge frontends by relative path:
    import '../../../kit/src/tokens.css';
    import '../../../kit/src/components.css';
    import { Sounding, Figure, Receipts, Button } from '../../../kit/src';
  In the frontend's vite.config: resolve.dedupe ['react', 'react-dom'] and
  server.fs.allow ['..', '../../kit'] so the kit uses the app's React.
*/
export * from './components/Mark';
export * from './components/Icons';
export * from './components/Controls';
export * from './components/Figure';
export * from './components/Sounding';
export * from './components/Receipts';
export * from './components/Case';
export * from './data/derive';
export type { Basis, LossKind, LossIssue, FeatureIssue, AreaInput, Period } from './data/sample';
export { PERIODS, AREAS as SAMPLE_AREA_INPUTS } from './data/sample';
