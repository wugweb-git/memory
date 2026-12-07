'use client';

import { CredentialsForm } from '../CredentialsForm';

export default function PublishingAccountsPage() {
  return (
    <CredentialsForm
      endpoint="/api/publishing/accounts"
      title="Publishing accounts"
      subtitle="Tokens that let the app post for you. Values are stored encrypted and never shown again."
      readyLabel="Ready to post"
      loadingLabel="Loading accounts"
      loadErrorLabel="Could not load publishing accounts."
    />
  );
}
