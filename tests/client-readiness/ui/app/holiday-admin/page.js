import AdminShell from "../../../../../components/admin/admin-shell";
export default function Page(){
 return <AdminShell admin={{id:"holiday-fixture-admin",name:"Fixture Administrator",username:"fixture.admin"}} active="overview" title="Overview" description="Holiday header fixture">
  <h2>Admin workspace</h2><p>Synthetic holiday presentation only.</p>
 </AdminShell>;
}
