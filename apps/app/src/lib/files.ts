import * as DocumentPicker from "expo-document-picker";
import { File } from "expo-file-system";
import { Platform } from "react-native";

/** A WhatsApp "Exporter la discussion" file: .txt content, or a .zip sent as base64. */
export async function pickChatExport(): Promise<{ name: string; text?: string; zipBase64?: string } | null> {
  const res = await DocumentPicker.getDocumentAsync({ type: ["text/plain", "application/zip", "application/x-zip-compressed", "*/*"], copyToCacheDirectory: true });
  if (res.canceled || !res.assets[0]) return null;
  const a = res.assets[0];
  const isZip = a.name.toLowerCase().endsWith(".zip") || (a.mimeType ?? "").includes("zip");
  if (Platform.OS === "web" && a.file) {
    if (!isZip) return { name: a.name, text: await a.file.text() };
    const bytes = new Uint8Array(await a.file.arrayBuffer());
    let bin = "";
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return { name: a.name, zipBase64: btoa(bin) };
  }
  const f = new File(a.uri);
  return isZip ? { name: a.name, zipBase64: await f.base64() } : { name: a.name, text: await f.text() };
}
