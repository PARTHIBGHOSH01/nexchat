import { createContext, useContext, useEffect, useState, useCallback } from "react";
import { api } from "../api";
const AuthContext = createContext(null);
export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const restore = useCallback(async () => {
    setLoading(true); setError("");
    try { setUser(await api("/auth/me")); }
    catch (e) { if (e.status !== 401) setError(e.message); setUser(null); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { restore(); }, [restore]);
  const signIn = async (mode, data) => setUser(await api("/auth/" + mode, { method: "POST", body: data }));
  const logout = async () => { await api("/auth/logout", { method: "POST" }); setUser(null); };
  const update = async data => setUser(await api("/auth/me", { method: "PATCH", body: data }));
  return <AuthContext.Provider value={{ user, loading, error, restore, signIn, logout, update }}>{children}</AuthContext.Provider>;
}
export const useAuth = () => useContext(AuthContext);
