/** Inert token cache for the keyless z0live Clerk stub. */
export const tokenCache = {
  getToken: async (_key: string): Promise<string | null> => null,
  saveToken: async (_key: string, _token: string): Promise<void> => undefined,
  clearToken: async (_key: string): Promise<void> => undefined,
};
