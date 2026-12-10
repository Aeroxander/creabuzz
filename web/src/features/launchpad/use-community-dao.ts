/**
 * The community's money (`useOrgMoney`) and what it says of the community's own DAO (`communityDaoOf`): still read,
 * failed, bound or none. A failed read stays failed while Try again runs (`useReadRetry`), so the Treasury tab it keeps,
 * and the Try again in it, do not go away for the length of the read.
 */

import { useReadRetry } from "@/features/pot/use-read-retry";

import { communityDaoOf } from "./lib/money-kit";
import { useOrgMoney } from "./use-launches";

const ORG_MONEY_KEY = ["launchpad", "org-money"];

export function useCommunityDao() {
  const orgMoney = useOrgMoney();
  const retry = useReadRetry(orgMoney, ORG_MONEY_KEY);
  return {
    orgMoney,
    retry,
    community: communityDaoOf(orgMoney.data?.bindings, retry.error !== null),
  };
}
