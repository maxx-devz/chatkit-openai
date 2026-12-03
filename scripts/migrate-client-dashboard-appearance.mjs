import pg from "pg";
import {readFile} from "node:fs/promises";

async function main(){
  const [flag,name,...extra]=process.argv.slice(2);
  if(flag!=="--confirm-database"||!name||extra.some(value=>value!=="--allow-remote"))
    throw Error("Provide --confirm-database DATABASE_NAME and, only for an approved remote target, --allow-remote.");
  const url=new URL(process.env.DATABASE_URL||"");
  if(!["postgres:","postgresql:"].includes(url.protocol)||decodeURIComponent(url.pathname.slice(1))!==name)
    throw Error("Configured database does not match the confirmed name.");
  if(!["localhost","127.0.0.1","[::1]"].includes(url.hostname)&&!extra.includes("--allow-remote"))
    throw Error("Remote migration requires separate approval and --allow-remote.");
  const db=new pg.Client({connectionString:url.href,connectionTimeoutMillis:8000});
  try{
    await db.connect();
    if((await db.query("SELECT current_database() AS name")).rows[0]?.name!==name)throw Error("Database identity mismatch.");
    await db.query("BEGIN");
    await db.query("SET LOCAL lock_timeout='3s'");
    await db.query("SELECT pg_advisory_xact_lock(734901,205)");
    await db.query(await readFile(new URL("../database/client-dashboard-appearance.sql",import.meta.url),"utf8"));
    await db.query("COMMIT");
    console.log("Client dashboard appearance table ready. Existing client records and AI settings were not changed.");
  }catch(error){await db.query("ROLLBACK").catch(()=>{});throw error;}
  finally{await db.end();}
}
main().catch(error=>{console.error("Dashboard appearance migration stopped",{code:error?.code||"setup_error"});process.exitCode=1;});
