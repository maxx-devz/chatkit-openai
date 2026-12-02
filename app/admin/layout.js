import AdminDraftProvider from "@/components/admin/admin-draft-provider";
import AdminFloatingAssistant from "@/components/admin/admin-floating-assistant";
export default function AdminLayout({children}) {return <AdminDraftProvider>{children}<AdminFloatingAssistant /></AdminDraftProvider>;}
