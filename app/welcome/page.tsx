import { TermsGate } from "@/components/shell/terms-gate";
import { WelcomeScreen } from "@/components/welcome/welcome-screen";

/* Làm quen lần đầu (docs/03-screens.md mục 14, issue M4-04). Ngoài khung ứng dụng. */
export default function Page() {
  return (
    <>
      <WelcomeScreen />
      <TermsGate />
    </>
  );
}
