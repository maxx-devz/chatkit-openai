import AiModelControls from "@/components/admin/ai-model-controls";

export default function ModelControlsFixture() {
  return <main style={{ maxWidth: 1250, margin: "24px auto", padding: 16 }}>
    <h1>AI Usage controls — isolated browser fixture</h1>
    <p>No live provider or database calls. Tests intercept all API requests.</p>
    <AiModelControls />
    <button type="button">Outside controls</button>
  </main>;
}
