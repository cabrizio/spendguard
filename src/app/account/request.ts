// Account routes use the shared household guard. The request kind for the
// denial log comes from the route path, e.g. /account/snapshot.
export {
  guardHousehold as accountRequest,
  databaseStatus,
} from "../../lib/security/guard.ts";
