import { Navigate } from "react-router-dom";
import { useAuthStore } from "../store/authStore";

export default function ProtectedRoute({ children }) {
  const { token, loading } = useAuthStore();
  if (loading) return <div className="screen-loader"><span className="spinner" />Finding your seat…</div>;
  return token ? children : <Navigate to="/login" replace />;
}
