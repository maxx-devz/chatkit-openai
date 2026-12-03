import DashboardAppearance from "../../../../../components/admin/dashboard-appearance";
export default function DashboardAppearanceFixture(){
  return <main style={{padding:12,maxWidth:1200,margin:"0 auto"}}><DashboardAppearance initialData={{ready:true,clients:[
    {id:"1",name:"Fixture Client",style:"classic"},{id:"2",name:"Second Fixture Client",style:"dark"}
  ]}}/></main>;
}
