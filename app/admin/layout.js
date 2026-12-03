import AdminDraftProvider from "@/components/admin/admin-draft-provider";
import AdminFloatingAssistant from "@/components/admin/admin-floating-assistant";
import { adminTheme } from "@/config/admin-theme";
export default function AdminLayout({ children }) {
  return (
    <div style={adminTheme}>
      <AdminDraftProvider><AdminFloatingAssistant>{children}</AdminFloatingAssistant></AdminDraftProvider>
    </div>
  );
}
