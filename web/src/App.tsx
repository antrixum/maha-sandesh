import { lazy, Suspense } from "react";
import { Navigate, Route, Routes } from "react-router";
import { PortalLayout } from "./portal/PortalLayout";
import { Chat } from "./portal/Chat";
import { Home } from "./portal/Home";
import { Choose } from "./portal/Choose";
import { SignIn } from "./portal/SignIn";
import { MyAlerts } from "./portal/MyAlerts";
import { Translate } from "./portal/Translate";
import { How } from "./portal/How";

// Its own chunk: people on the portal never download the admin console.
const AdminApp = lazy(() => import("./admin/AdminApp"));

export function App() {
  return (
    <Routes>
      <Route path="/admin/*" element={<Suspense fallback={null}><AdminApp /></Suspense>} />
      <Route element={<PortalLayout />}>
        {/* Ask is the landing page. One layout route for / and /chat/<id>, so going from a new
            question to its conversation's address as the answer arrives keeps the page. */}
        <Route element={<Chat />}>
          <Route index element={null} />
          <Route path="chat/:id?" element={null} />
        </Route>
        <Route path="alerts" element={<Home />} />
        <Route path="latest" element={<Home />} />
        <Route path="choose" element={<Choose />} />
        <Route path="sign-in" element={<SignIn />} />
        <Route path="my-alerts" element={<MyAlerts />} />
        <Route path="translate" element={<Translate />} />
        <Route path="how" element={<How />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}
