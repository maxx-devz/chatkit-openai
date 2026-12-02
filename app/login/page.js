import Image from "next/image";
import { headers } from "next/headers";
import { redirect } from "next/navigation";

import LoginForm from "@/components/auth/login-form";
import aocLogo from "@/aoc-logo.png";
import { auth, isPortalAuthConfigured } from "@/lib/auth";
import styles from "@/components/auth/login.module.css";

export const metadata = {
  title: "Sign in | AOC Portal",
};

export const dynamic = "force-dynamic";

export default async function LoginPage() {
  const configured = isPortalAuthConfigured();
  if (configured) {
    const session = await auth.api.getSession({ headers: await headers() });
    if (session?.user?.id) redirect("/");
  }

  return (
    <main className={styles.page}>
      <section className={styles.card} aria-labelledby="login-title">
        <div className={styles.brand}>
          <Image
            className={styles.brandLogo}
            src={aocLogo}
            alt="Always Open Commerce"
            priority
          />
        </div>
        <div className={styles.intro}>
          <h1 id="login-title" style={{textAlign:"center"}}>Welcome back</h1>
          <p style={{textAlign:"center"}}>
            Sign in to your AOC workspace. Your account opens your client,
            administrator, or internal portal.
          </p>
        </div>
        <LoginForm configured={configured} />
        <p className={styles.footer}>Always Open Commerce Portal</p>
      </section>
    </main>
  );
}
