'use client';

import { CredentialsForm } from '../CredentialsForm';

export default function IntegrationCredentialsPage() {
  return (
    <CredentialsForm
      endpoint="/api/integrations/credentials"
      title="Integration credentials"
      subtitle="Keys that let the app read Notion, Google, Spotify and iCloud. Secrets are stored encrypted, and only the last 4 characters are shown."
      readyLabel="Ready"
      loadingLabel="Loading credentials"
      loadErrorLabel="Could not load credentials."
    />
  );
}
