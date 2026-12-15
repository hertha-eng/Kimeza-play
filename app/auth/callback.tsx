import { useEffect, useState } from "react";
import { useRouter } from "expo-router";
import * as Linking from "expo-linking";
import { ActivityIndicator, Platform, StyleSheet, Text, View } from "react-native";
import { supabase } from "../../src/lib/supabase";

export default function AuthCallbackScreen() {
  const router = useRouter();
  const [message, setMessage] = useState("Completing your sign-in…");
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    let processing = false;

    async function complete(url: string | null) {
      if (!active || processing) return;

      // On web, Expo Router has already opened this route. Read the actual
      // browser URL because Linking.getInitialURL() is not reliable there.
      const callbackUrl =
        Platform.OS === "web" && typeof window !== "undefined"
          ? window.location.href
          : url;

      if (!callbackUrl || !supabase) {
        if (active) {
          setMessage("The sign-in response could not be opened. Return to Kimeza Play and try again.");
          setLoading(false);
        }
        return;
      }

      let parsedUrl: URL;
      try {
        parsedUrl = new URL(callbackUrl);
      } catch {
        if (active) {
          setMessage("The sign-in response is not a valid link. Please try again.");
          setLoading(false);
        }
        return;
      }

      const code = parsedUrl.searchParams.get("code");
      const tokenHash = parsedUrl.searchParams.get("token_hash");
      const type = parsedUrl.searchParams.get("type") ?? "signup";
      const authError =
        parsedUrl.searchParams.get("error_description") ??
        parsedUrl.searchParams.get("error");

      if (authError) {
        if (active) {
          setMessage(authError);
          setLoading(false);
        }
        return;
      }

      if (!code && !tokenHash) {
        if (active) {
          setMessage("This sign-in link is incomplete or has expired. Return to Kimeza Play and try again.");
          setLoading(false);
        }
        return;
      }

      processing = true;
      try {
        if (code) {
          const { error } = await supabase.auth.exchangeCodeForSession(code);
          if (error) throw error;
        } else {
          const { error } = await supabase.auth.verifyOtp({
            token_hash: tokenHash!,
            type: type as "signup" | "email"
          });
          if (error) throw error;
        }

        if (active) {
          setMessage("Sign-in successful. Opening your member dashboard…");
          setLoading(false);
          router.replace("/dashboard");
        }
      } catch (e) {
        if (active) {
          setMessage(e instanceof Error ? e.message : "We could not complete sign-in. Please try again.");
          setLoading(false);
        }
      }
    }

    if (Platform.OS === "web" && typeof window !== "undefined") {
      void complete(window.location.href);
    } else {
      void Linking.getInitialURL().then(complete);
    }

    const sub = Linking.addEventListener("url", ({ url }) => {
      if (Platform.OS !== "web") void complete(url);
    });

    return () => {
      active = false;
      sub.remove();
    };
  }, [router]);

  return (
    <View style={styles.page}>
      {loading && <ActivityIndicator color="#176B45" />}
      <Text style={styles.text}>{message}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: "#F4F7F3", alignItems: "center", justifyContent: "center", padding: 28 },
  text: { color: "#153B30", textAlign: "center", lineHeight: 22, marginTop: 18 }
});
