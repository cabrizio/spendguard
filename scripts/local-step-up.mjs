// Local synthetic stack only: the step-up key that dev:local installs in
// Supabase Vault and passes to Next as STEP_UP_SECRET. Live tests use it to
// confirm owner actions without reading email. Never use it elsewhere.
export const localStepUpKey = "spendguard-local-step-up-key-not-for-hosted-use";
