import ChatKitAssistant from "../../../../../components/ai-assistant/chatkit-assistant";
import styles from "../../../../../components/ai-assistant/ai-assistant-panel.module.css";
export default function Page() {
  return <main style={{padding:12,maxWidth:1200,margin:"0 auto"}}><section className={styles.panel}>
    <header className={styles.header}><h2>Client assistant fixture</h2></header>
    <div className={styles.body}><ChatKitAssistant clientId="1" clientName="Fixture client" domainKey="synthetic-domain-key"/></div>
  </section></main>;
}
