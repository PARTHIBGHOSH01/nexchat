import { BrowserRouter, Routes, Route, Navigate } from "react-router-dom";
import { useAuth } from "./context/AuthContext";
import Auth from "./pages/Auth";
import Workspace from "./pages/Workspace";
import "./styles.css";
function Gate() {
  const auth = useAuth();
  if (auth.loading) return <main className="full-center"><span className="loader"/>Connecting to NexChat…</main>;
  if (auth.error) return <main className="full-center"><p>{auth.error}</p><button className="primary" onClick={auth.restore}>Try again</button></main>;
  return <Routes>
    <Route path="/login" element={auth.user ? <Navigate to="/rooms" replace/> : <Auth mode="login"/>}/>
    <Route path="/register" element={auth.user ? <Navigate to="/rooms" replace/> : <Auth mode="register"/>}/>
    <Route path="/rooms" element={auth.user ? <Workspace/> : <Navigate to="/login" replace/>}/>
    <Route path="/chat/:roomId" element={auth.user ? <Workspace/> : <Navigate to="/login" replace/>}/>
    <Route path="*" element={<Navigate to={auth.user ? "/rooms" : "/login"} replace/>}/>
  </Routes>;
}
export default function App() { return <BrowserRouter><Gate/></BrowserRouter>; }
