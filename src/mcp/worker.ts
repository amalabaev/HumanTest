import { application, type Assets } from './site';

// Build-time constants. The server receives no credentials or storage bindings.
declare const HUMANTEST_ASSETS: Assets;
declare const HUMANTEST_CHALLENGE: string;
export default { fetch: application(HUMANTEST_ASSETS, HUMANTEST_CHALLENGE) };
