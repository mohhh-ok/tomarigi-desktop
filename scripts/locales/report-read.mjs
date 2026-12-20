// The read button at the end of every report (docs/design/reports.md "The read button at the end of every report
// (R26)"). ja is the user's choice. Shape: Record<KeyName, Record<Locale, string>>.

export default {
  // The button after the report's last part: tells the AI the report was read, sends what is written, ends the report
  reportRead: {
    en: "I've read it — tell the AI and close", ja: "読んだと伝えて閉じる", zh_CN: "告诉 AI 已读并关闭", zh_TW: "告訴 AI 已讀並關閉",
    ko: "읽었다고 AI에 알리고 닫기", es: "Decirle a la IA que lo leí y cerrar", es_419: "Decirle a la IA que lo leí y cerrar",
    pt_BR: "Avisar a IA que li e fechar", pt_PT: "Avisar a IA de que li e fechar", fr: "Dire à l’IA que j’ai lu et fermer",
    de: "Der KI sagen, dass ich es gelesen habe, und schließen", it: "Dire all’IA che l’ho letto e chiudere",
    nl: "De AI laten weten dat ik het gelezen heb en sluiten", pl: "Powiedz AI, że przeczytane, i zamknij",
    ru: "Сообщить ИИ, что прочитано, и закрыть", uk: "Повідомити ШІ, що прочитано, і закрити",
    tr: "Yapay zekâya okuduğumu söyle ve kapat", ar: "إخبار الذكاء الاصطناعي بأنني قرأته وإغلاقه",
    he: "לומר ל־AI שקראתי ולסגור", fa: "به هوش مصنوعی بگو خواندم و ببند", hi: "AI को बताएँ कि पढ़ लिया और बंद करें",
    bn: "AI-কে জানান যে পড়েছি এবং বন্ধ করুন", id: "Beri tahu AI bahwa sudah dibaca, lalu tutup",
    ms: "Beritahu AI bahawa sudah dibaca, kemudian tutup", th: "บอก AI ว่าอ่านแล้วและปิด", vi: "Báo AI là đã đọc và đóng",
    fil: "Sabihin sa AI na nabasa ko na, at isara", sv: "Säg till AI:n att jag har läst och stäng",
    no: "Si fra til KI-en at jeg har lest, og lukk", da: "Fortæl AI’en, at jeg har læst den, og luk",
    fi: "Kerro tekoälylle, että luin, ja sulje", cs: "Říct AI, že jsem to přečetl, a zavřít",
    el: "Ενημέρωση της ΤΝ ότι το διάβασα και κλείσιμο", hu: "Szólni az MI-nek, hogy elolvastam, és bezárni",
    ro: "Spune-i AI-ului că am citit și închide", sk: "Povedať AI, že som to prečítal, a zavrieť",
    bg: "Кажи на ИИ, че съм прочел, и затвори", hr: "Reci AI-ju da sam pročitao i zatvori",
    lt: "Pranešti DI, kad perskaičiau, ir uždaryti", lv: "Pateikt MI, ka izlasīju, un aizvērt",
    et: "Ütle tehisarule, et lugesin, ja sulge", sl: "Povej UI, da sem prebral, in zapri", ca: "Dir a la IA que ho he llegit i tancar",
  },
  // Right under the button while something is written (a comment, the note or an attachment): the press doesn't
  // discard it. "What you wrote", not "comments": the note and attachments aren't called comments in the window
  reportReadWritten: {
    en: "Anything you've written is sent too", ja: "書いた内容も一緒に送ります", zh_CN: "你写的内容也会一起发送",
    zh_TW: "你寫的內容也會一起送出", ko: "작성한 내용도 함께 보냅니다", es: "Lo que escribiste se envía también",
    es_419: "Lo que escribiste se envía también", pt_BR: "O que você escreveu também é enviado", pt_PT: "O que escreveu também é enviado",
    fr: "Ce que vous avez écrit est envoyé aussi", de: "Was du geschrieben hast, wird mitgeschickt",
    it: "Anche quello che hai scritto viene inviato", nl: "Wat je hebt geschreven, wordt meegestuurd",
    pl: "To, co napisano, też zostanie wysłane", ru: "Написанное тоже будет отправлено", uk: "Написане теж буде надіслано",
    tr: "Yazdıkların da birlikte gönderilir", ar: "سيُرسَل ما كتبته معه", he: "מה שכתבת יישלח יחד איתו",
    fa: "آنچه نوشته‌اید هم همراهش فرستاده می‌شود", hi: "आपने जो लिखा वह भी साथ भेजा जाएगा", bn: "আপনি যা লিখেছেন তাও সঙ্গে পাঠানো হবে",
    id: "Yang Anda tulis ikut dikirim", ms: "Apa yang anda tulis turut dihantar", th: "สิ่งที่คุณเขียนจะถูกส่งไปด้วย",
    vi: "Nội dung bạn đã viết cũng được gửi kèm", fil: "Kasamang ipapadala ang isinulat mo", sv: "Det du har skrivit skickas också",
    no: "Det du har skrevet, sendes også", da: "Det, du har skrevet, sendes også", fi: "Kirjoittamasi lähetetään samalla",
    cs: "To, co jste napsali, se odešle také", el: "Ό,τι έγραψες στέλνεται μαζί", hu: "Amit írtál, az is elmegy vele",
    ro: "Ce ai scris se trimite și el", sk: "To, čo ste napísali, sa odošle tiež", bg: "Написаното също се изпраща",
    hr: "Ono što ste napisali šalje se također", lt: "Tai, ką parašėte, irgi bus išsiųsta", lv: "Tas, ko uzrakstījāt, arī tiks nosūtīts",
    et: "Kirjutatu saadetakse ka", sl: "Kar ste napisali, se pošlje zraven", ca: "El que has escrit també s’envia",
  },
};
