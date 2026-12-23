// A report's fields for a secret (docs/design/reports.md "Secret fields (#85)"). Shape: Record<KeyName, Record<Locale, string>>.

export default {
  // Before the file's path and the key's name
  reportSecretFile: { en: "File", ja: "保存先のファイル" },
  reportSecretKey: { en: "Key", ja: "キー" },
  // What saving will do to the file
  reportSecretAdd: { en: "A line with this key will be added to the file.", ja: "このキーの行を、ファイルに書き足します。" },
  reportSecretFill: { en: "This key is in the file with no value yet. Your value will go there.", ja: "このキーはファイルにありますが、値が空です。そこに値を入れます。" },
  reportSecretReplace: { en: "This key already has a value in the file. Saving replaces it.", ja: "このキーには、もう値が入っています。保存すると、新しい値に置き換わります。" },
  reportSecretCreate: { en: "This file doesn’t exist yet. Saving creates it.", ja: "このファイルはまだありません。保存すると、新しく作ります。" },
  // Things to be careful of; saving stays possible
  reportSecretOutside: { en: "This file is outside the folder the AI is working in. Check that it is the right place.", ja: "AI が作業しているフォルダの外にあるファイルです。保存先が合っているか確かめてください。" },
  reportSecretGitCould: { en: "This file can be included in a Git commit. Anyone who can see the repository would then see the value.", ja: "このファイルは Git のコミットに入ることがあります。入ると、リポジトリを見られる人には値も見えます。" },
  reportSecretGitUnknown: { en: "Couldn’t check whether Git ignores this file. If it doesn’t, the value could be included in a commit.", ja: "このファイルが Git のコミットに入るかどうかを、確かめられませんでした。" },
  reportSecretReaders: { en: "Read by $NAMES$, the value will not be exactly what you entered. If you don’t use it with this file, this is no problem.", ja: "$NAMES$ でこのファイルを読むと、入力したとおりの値になりません。使っていなければ、このまま保存して大丈夫です。" },
  // The field and its buttons
  reportSecretPlaceholder: { en: "Paste the value", ja: "ここに値を貼り付け" },
  reportSecretShow: { en: "Show", ja: "表示" },
  reportSecretHide: { en: "Hide", ja: "隠す" },
  reportSecretSave: { en: "Save", ja: "保存" },
  reportSecretDoReplace: { en: "Replace", ja: "置き換える" },
  reportSecretSaved: { en: "Saved. “Send to AI” tells the AI that it was saved; the value isn’t sent. If it was wrong, enter it again.", ja: "保存しました。「AI に送る」を押すと、保存したことを AI に伝えます（値は送りません）。間違えたときは、もう一度入力すると置き換えられます。" },
  reportSecretSavedWithdrawn: { en: "Saved. If it was wrong, enter it again.", ja: "保存しました。間違えたときは、もう一度入力すると置き換えられます。" },
  // Why the field can't be used: what the AI wrote is wrong
  reportSecretWhyMalformed: { en: "The AI didn’t say properly which file and key to save to, so this can’t be used.", ja: "AI が書いた保存先（ファイルとキー）を読み取れないので、この欄は使えません。" },
  reportSecretWhyHiddenCharacter: { en: "What the AI wrote here has invisible characters in it, so this can’t be used.", ja: "AI が書いた保存先に、目に見えない文字が混ざっているので、この欄は使えません。" },
  reportSecretWhyRelativePath: { en: "The AI didn’t write the file’s full path, so it isn’t clear where to save, and this can’t be used.", ja: "AI がファイルの場所を途中からしか書いていないので、保存先が決まらず、この欄は使えません。" },
  reportSecretWhyBadKey: { en: "The key the AI wrote has characters a key can’t have, so this can’t be used.", ja: "AI が書いたキーに、キーに使えない文字があるので、この欄は使えません。" },
  reportSecretTellAi: { en: "When you send or close this report, the AI is told why.", ja: "この報告を送るか閉じると、理由が AI に伝わります。" },
  // Why the field can't be used: the file
  reportSecretWhyNoHome: { en: "Your home folder couldn’t be found, so this can’t be saved.", ja: "ホームフォルダが見つからないので、保存できません。" },
  reportSecretWhyNoFolder: { en: "The folder for this file doesn’t exist. Create the folder, then come back here to save.", ja: "このファイルを置くフォルダがありません。フォルダを作ってからこの窓に戻ると、保存できます。" },
  reportSecretWhyBrokenLink: { en: "This file is a link, and what it points to doesn’t exist, so this can’t be saved.", ja: "このファイルはリンクで、リンク先のファイルがないので、保存できません。" },
  reportSecretWhyNotFile: { en: "This isn’t an ordinary file (it may be a folder), so this can’t be saved.", ja: "ふつうのファイルではない（フォルダなど）ので、保存できません。" },
  reportSecretWhyStartupFile: { en: "This is one of your shell’s settings files. What is in it runs as commands, so nothing is saved there.", ja: "シェルの設定ファイルです。中身がコマンドとして実行されるので、ここには保存しません。" },
  reportSecretWhyTooLarge: { en: "This file is too large (over 1 MB), so this can’t be saved.", ja: "ファイルが大きすぎる（1 MB を超えている）ので、保存できません。" },
  reportSecretWhyCantRead: { en: "This file can’t be read. Allow Tomarigi to read it, then come back here.", ja: "このファイルを読めません。Tomarigi が読めるように許可してから、この窓に戻ってください。" },
  reportSecretWhyCantWrite: { en: "You don’t have permission to write to this file or its folder. Change that, then come back here.", ja: "このファイルかフォルダに、書き込む権限がありません。権限を変えてから、この窓に戻ってください。" },
  reportSecretWhyOtherUser: { en: "This file belongs to another user of this computer, so nothing is saved there.", ja: "このコンピュータのほかのユーザーが持っているファイルなので、保存できません。" },
  reportSecretWhyHardLink: { en: "This file also appears under another name (a hard link). Saving would leave only one of them changed, so nothing is saved.", ja: "同じ中身が別の名前のファイルとしても置かれています（ハードリンク）。保存すると片方だけが変わってしまうので、保存できません。" },
  // Why the field can't be used: a line of the file can't be read
  reportSecretWhyLine: { en: "Line $LINE$ of this file can’t be read, so this can’t be saved.", ja: "ファイルの $LINE$ 行目を読み取れないので、保存できません。" },
  reportSecretLineNotAssignment: { en: "The line isn’t in the form KEY=value.", ja: "「キー=値」の形になっていません。" },
  reportSecretLineQuote: { en: "A quotation mark (' or \") on it has no partner, or has text right after it.", ja: "引用符（' か \"）の片方が足りないか、閉じたあとに文字が続いています。" },
  reportSecretLineBackslash: { en: "It has a \\ before a quotation mark or at its end, which programs read in different ways.", ja: "引用符の前か行の終わりに \\ があり、読むプログラムによって値が変わります。" },
  reportSecretLineShares: { en: "“$KEY$=” is inside another key’s value. Put that value in quotation marks.", ja: "ほかのキーの値の中に「$KEY$=」があります。その値を引用符で囲んでください。" },
  reportSecretLineCharacters: { en: "It has characters that can’t be read as text (UTF-8).", ja: "文字として読めない部分があります（UTF-8 ではありません）。" },
  reportSecretMendLine: { en: "Correct the line, then come back here to save.", ja: "その行を直してからこの窓に戻ると、保存できます。" },
  // Why what was entered wasn't saved
  reportSecretChanged: { en: "Not saved yet, as the file has changed. Check what is said above, then save again.", ja: "ファイルの中身が変わったので、まだ保存していません。上の説明を確かめて、もう一度保存してください。" },
  reportSecretFailed: { en: "Couldn’t save. The file is as it was, and your value is still here. Try again.", ja: "保存できませんでした。ファイルは元のままで、入力した値もここに残っています。もう一度試してください。" },
  reportSecretLineBreak: { en: "A value with a line break in it can’t be saved. Copy the value alone and paste it again.", ja: "途中で改行している値は保存できません。値だけをコピーして、もう一度貼り付けてください。" },
  reportSecretControlCharacter: { en: "This has an invisible control character in it, so it can’t be saved. Copy the value again.", ja: "目に見えない制御文字が混ざっているので、保存できません。値をコピーし直してください。" },
  reportSecretEndsInBackslash: { en: "A value ending in \\ can’t be saved, as some programs would read the next line wrongly.", ja: "\\ で終わる値は保存できません。次の行まで間違って読むプログラムがあるためです。" },
  reportSecretNoCommonForm: { en: "This value has both ' and $CHARS$ in it. There is no way to write that which programs read correctly, so it can’t be saved. Use another value if you can.", ja: "' と $CHARS$ が両方ある値は、どう書いても正しく読めないプログラムがあるので、保存できません。できれば別の値にしてください。" },
  // Sending with something entered and not saved
  reportSecretReplaceAsk: { en: "Replace the values there now and send?", ja: "今ある値を置き換えて送りますか？" },
  reportSecretReplaceDetail: { en: "What you entered hasn’t been saved yet, and these keys already have a value. The values there now can’t be brought back.", ja: "入力した値をまだ保存していません。次のキーにはもう値が入っていて、置き換えると元の値には戻せません。" },
  reportSecretGoBack: { en: "Go back", ja: "戻る" },
  reportSecretReplaceDo: { en: "Replace and send", ja: "置き換えて送る" },
  reportSecretNotSent: { en: "Not sent, as a value you entered couldn’t be saved. See why at that field, or empty it and send.", ja: "入力した値を保存できなかったので、まだ送っていません。その欄の説明を見て直すか、欄を空にしてから送ってください。" },
  // Above "Send to AI" while nothing is written, in a report with such fields
  reportSecretSendHintEmpty: { en: "Enter a value, write a comment or attach a file to send", ja: "値を入力するか、コメントを書くか、ファイルを添付すると送れます" },
  // Closing with something saved or entered
  reportSecretCloseAsk: { en: "Close without sending to the AI?", ja: "AI に送らずに閉じますか？" },
  reportSecretCloseDetail: { en: "Closing ends this report.", ja: "閉じると、この報告は終わります。" },
  reportSecretCloseEntered: { en: "Values you entered and haven’t saved will be lost.", ja: "入力して、まだ保存していない値は消えます。" },
  reportSecretCloseSaved: { en: "Values you saved stay in their files, and the AI is told that they were saved.", ja: "保存した値はファイルに残り、保存したことは AI に伝わります。" },
  reportSecretCloseDo: { en: "Close without sending", ja: "送らずに閉じる" },
  reportSecretWithdrawnAsk: { en: "Close this report?", ja: "この報告を閉じますか？" },
  reportSecretWithdrawnSaved: { en: "Values you saved stay in their files. The AI is no longer waiting, so tell it that they were saved: “Copy all” gives you text to paste.", ja: "保存した値はファイルに残ります。AI はもう待っていないので、保存したことは伝わりません。伝えるには「すべてコピー」を押して、AI との会話に貼ってください。" },
  // A line each in "Copy all"
  reportSecretCopySaved: { en: "$LABEL$: saved as $KEY$ in $FILE$", ja: "$LABEL$: $FILE$ の $KEY$ に保存しました" },
  reportSecretCopyMissing: { en: "$LABEL$: not saved ($KEY$ in $FILE$)", ja: "$LABEL$: まだ保存していません（$FILE$ の $KEY$）" },
};
