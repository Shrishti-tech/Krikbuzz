import { Navigate, Route, Routes } from "react-router-dom";
import { lazy, Suspense, useEffect } from "react";
import { useAuthStore } from "./store/authStore";
import { authService } from "./services/authService";
import { shouldEndSession } from "./services/session";
import { useThemeStore } from "./store/themeStore";
import ThemeToggle from "./components/ThemeToggle";
import { ToastProvider } from "./components/Toast";
import ProtectedRoute from "./components/ProtectedRoute";
import PwaRuntime from "./components/PwaRuntime";

// Route-level code splitting: each page is downloaded when first visited.
const LandingPage = lazy(() => import("./pages/LandingPage"));
const LoginPage = lazy(() => import("./pages/LoginPage"));
const SignupPage = lazy(() => import("./pages/SignupPage"));
const DashboardPage = lazy(() => import("./pages/DashboardPage"));
const MatchCentrePage = lazy(() => import("./pages/MatchCentrePage"));
const LeaderboardPage = lazy(() => import("./pages/LeaderboardPage"));
const AdminPage = lazy(() => import("./pages/AdminPage"));

function App() {
  const { token, setUser, setLoading, logout } = useAuthStore();
  const theme = useThemeStore((state) => state.theme);

  useEffect(() => {
    document.body.dataset.theme = theme;
  }, [theme]);

  useEffect(() => {
    let active = true;
    if (!token) {
      setLoading(false);
      return () => { active = false; };
    }
    authService.me()
      .then(({ user }) => { if (active) setUser(user); })
      .catch((error) => { if (active && shouldEndSession(error)) logout(); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [token, logout, setLoading, setUser]);

  return (
    <ToastProvider>
      <Suspense fallback={<div className="screen-loader"><span className="spinner" />Finding your seat…</div>}>
        <Routes>
          <Route path="/" element={<LandingPage />} />
          <Route path="/login" element={<><ThemeToggle floating /><LoginPage /></>} />
          <Route path="/signup" element={<><ThemeToggle floating /><SignupPage /></>} />
          <Route
            path="/dashboard"
            element={<ProtectedRoute><DashboardPage /></ProtectedRoute>}
          />
          <Route
            path="/matches/:matchId"
            element={<ProtectedRoute><MatchCentrePage /></ProtectedRoute>}
          />
          <Route
            path="/leaderboard"
            element={<ProtectedRoute><LeaderboardPage /></ProtectedRoute>}
          />
          <Route
            path="/admin"
            element={<ProtectedRoute><AdminPage /></ProtectedRoute>}
          />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </Suspense>
      <PwaRuntime />
    </ToastProvider>
  );
}

export default App;
