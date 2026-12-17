// The ChatGPT dot's paste text card under the watched folders (docs/design/chatgpt-dots.md "The dot's status file").
// Shape: Record<KeyName, Record<Locale, string>>.
// DRAFT: only en / ja are written; the other locales repeat en until the wording is reviewed
const OTHERS = ["zh_CN", "zh_TW", "ko", "es", "es_419", "pt_BR", "pt_PT", "fr", "de", "it", "nl", "pl", "ru", "uk", "tr", "ar", "he", "fa", "hi", "bn", "id", "ms", "th", "vi", "fil", "sv", "no", "da", "fi", "cs", "el", "hu", "ro", "sk", "bg", "hr", "lt", "lv", "et", "sl", "ca"];
const draft = (en, ja) => ({ en, ja, ...Object.fromEntries(OTHERS.map((l) => [l, en])) });

export default {
  dotStatusHeading: draft("Show a ChatGPT dot's state more accurately", "ChatGPT の dot の状態をもっと正確に出す"),
  dotStatusAbout: draft(
    "Paste the text below into your dot's instructions, and the dot will write whether it is working, done or waiting for you into a file on this Mac, and the bird will follow it. When the dot is done or waiting, the bird's speech bubble shows the dot's own short note. Without it, the bird shows as before.",
    "下の文を dot の指示に貼ると、dot が作業中・完了・返事待ちをこの Mac のファイルに書くようになり、鳥がそれに合わせて変わります。完了と返事待ちのときは、dot が書いた一言が吹き出しに出ます。貼らなくても、鳥はこれまでどおり出ます。",
  ),
  dotStatusCopy: draft("Copy the text for the instructions", "指示に貼る文をコピー"),
  dotStatusPrivacy: draft(
    "When you use the concierge, the dot's short note is sent to the AI you set up, as other sessions' replies are.",
    "吹き出しに出る一言は、コンシェルジュを使っているときは、ほかのセッションの返事と同じように、設定した AI に送られます。",
  ),
};
