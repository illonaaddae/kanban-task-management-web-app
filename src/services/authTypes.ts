export interface User {
  id: string;
  email: string;
  name: string;
  avatar?: string;
  /**
   * The server-stored theme. Optional because the mock and Appwrite providers
   * do not have one - only the API provider fills it in.
   */
  themePreference?: 'light' | 'dark';
  /**
   * Whether the address is proven. Optional for the same reason as
   * `themePreference`: only the API provider tracks it.
   */
  emailVerified?: boolean;
}

export interface AuthService {
  login(email: string, password: string): Promise<User>;
  loginWithSlack(): Promise<void>;
  loginWithGoogle(): Promise<void>;
  register(email: string, password: string, name: string): Promise<User>;
  logout(): Promise<void>;
  getCurrentUser(): Promise<User | null>;
  handleOAuthCallback(userId?: string, secret?: string): Promise<User | null>;
  updateProfile(name: string, avatarFile?: File): Promise<User>;
}
