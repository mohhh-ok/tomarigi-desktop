// A report's fields for a secret (docs/design/reports.md "Secret fields (#85)"). Shape: Record<KeyName, Record<Locale, string>>.

export default {
  // Before the file's path and the key's name
  reportSecretFile: { en: "File", ja: "保存先のファイル" },
  reportSecretKey: { en: "Key name", ja: "キーの名前" },
  // What saving will do to the file
  reportSecretAdd: { en: "A line with this name will be added to the file.", ja: "この名前の行を、ファイルに書き足します。" },
  reportSecretFill: { en: "This name is in the file with no value yet. Your value will go there.", ja: "この名前はファイルにありますが、値が空です。そこに値を入れます。" },
  reportSecretReplace: { en: "The file already has a value under this name. Yours will replace it.", ja: "この名前には、もう値が入っています。ここで入れた値に置き換わります。" },
  reportSecretCreate: { en: "This file doesn’t exist yet. Saving creates it.", ja: "このファイルはまだありません。保存すると、新しく作ります。" },
  reportSecretNotToAi: { en: "The value is only written to this file; it isn’t sent to the AI.", ja: "値はこのファイルに書くだけで、AI には送りません。" },
  // Things to be careful of; saving stays possible
  reportSecretOutside: { en: "This file is outside the folder the AI is working in. Check that it is the right place.", ja: "AI が作業しているフォルダの外にあるファイルです。保存先が合っているか確かめてください。" },
  reportSecretGitCould: { en: "If you save this and commit, the value is recorded in Git. If you don’t want that, don’t save yet: ask the AI in a comment to keep this file out of Git and send you this field again.", ja: "保存してコミットすると、値が Git に記録されます。記録したくないときは、まだ保存せずに、「このファイルを Git に入らないようにしてから、この欄をもう一度送って」とコメントで AI に頼んでください。" },
  reportSecretGitUnknown: { en: "Couldn’t check whether a commit would record this file in Git. If you aren’t sure, ask the AI in a comment to check before you commit.", ja: "コミットしたときに、このファイルが Git に記録されるかを確かめられませんでした。分からないときは、コミットする前に確かめるよう、コメントで AI に頼んでください。" },
  reportSecretReaders: { en: "The value has $CHARS$ in it, so a program that reads the file with $NAMES$ would get a different value.", ja: "値に $CHARS$ があるので、$NAMES$ でファイルを読むプログラムでは、違う値になります。" },
  reportSecretShMisreads: { en: "Because of how this file is written (its line endings, or spaces around =), a shell script that reads it with “source” would get a wrong value.", ja: "このファイルの書き方（改行の種類や = の前後の空白）のため、シェルスクリプトが source で読むと、違う値になります。" },
  reportSecretUnsure: { en: "If you aren’t sure whether your program reads it that way, save it, and ask the AI in a comment to check that the value is read correctly.", ja: "自分のプログラムがそうやって読むか分からないときは、保存してから、正しく読めるかを確かめるようコメントで AI に頼んでください。" },
  // The field and its buttons
  reportSecretPlaceholder: { en: "Paste the value", ja: "ここに値を貼り付け" },
  reportSecretShow: { en: "Show", ja: "表示" },
  reportSecretHide: { en: "Hide", ja: "隠す" },
  reportSecretSave: { en: "Save", ja: "保存" },
  reportSecretDoReplace: { en: "Replace", ja: "置き換える" },
  reportSecretSaved: { en: "Saved. When you press “Send to AI” or “$READ$”, the AI is told that it was saved (the value isn’t sent). If it was wrong, enter it again.", ja: "保存しました。「AI に送る」か「$READ$」を押すと、保存したことが AI に伝わります（値は送りません）。間違えたときは、もう一度入力すると置き換えられます。" },
  reportSecretSavedWithdrawn: { en: "Saved. To tell the AI, press “Copy all” and paste what it copies into your conversation with the AI (it doesn’t include the value). If it was wrong, enter it again.", ja: "保存しました。AI に伝えるには、「すべてコピー」を押して、AI との会話に貼ってください（値は入りません）。間違えたときは、もう一度入力すると置き換えられます。" },
  // Why the field can't be used: what the AI wrote is wrong
  reportSecretWhyMalformed: { en: "The AI didn’t say properly which file and name to save to, so this field can’t be used.", ja: "AI が指定した保存先（ファイルと名前）を読み取れないので、この欄は使えません。" },
  reportSecretWhyHiddenCharacter: { en: "What the AI wrote here has invisible characters in it, so this field can’t be used.", ja: "AI が指定した保存先に、目に見えない文字が混ざっているので、この欄は使えません。" },
  reportSecretWhyRelativePath: { en: "The AI didn’t say which folder the file is in, so this field can’t be used.", ja: "どのフォルダのファイルかを AI が指定していないので、この欄は使えません。" },
  reportSecretWhyBadKey: { en: "The name the AI gave has characters that can’t be used in one, so this field can’t be used.", ja: "AI が指定した名前に、使えない文字があるので、この欄は使えません。" },
  reportSecretTellAi: { en: "When you send or close this report, the AI is told why, so it can send you a corrected one.", ja: "この報告を送るか閉じると、理由が AI に伝わり、AI が直して送り直せます。" },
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
  reportSecretWhyHardLink: { en: "This file also exists under another name (a hard link). Saving from here would break the link between them, so it can’t be saved. Open the file in an editor and write the value there.", ja: "このファイルは、別の名前でも置かれています（ハードリンク）。ここから保存するとつながりが切れるので、保存できません。エディタでファイルを開いて、値を書いてください。" },
  // Why the field can't be used: a line of the file can't be read
  reportSecretWhyLine: { en: "Line $LINE$ of this file can’t be read, so this can’t be saved.", ja: "ファイルの $LINE$ 行目を読み取れないので、保存できません。" },
  reportSecretLineNotAssignment: { en: "The line isn’t in the form KEY=value.", ja: "「キー=値」の形になっていません。" },
  reportSecretLineQuote: { en: "A quotation mark (' or \") on it has no partner, or has text right after it.", ja: "引用符（' か \"）の片方が足りないか、閉じたあとに文字が続いています。" },
  reportSecretLineBackslash: { en: "It has a \\ before a quotation mark or at its end, which programs read in different ways.", ja: "引用符の前か行の終わりに \\ があり、読むプログラムによって値が変わります。" },
  reportSecretLineShares: { en: "“$KEY$=” is inside another key’s value. Put that value in quotation marks.", ja: "ほかのキーの値の中に「$KEY$=」があります。その値を引用符で囲んでください。" },
  reportSecretLineCharacters: { en: "It has characters that can’t be read as text (UTF-8).", ja: "文字として読めない部分があります（UTF-8 ではありません）。" },
  reportSecretMendLine: { en: "Correct the line and come back to this window, and you can save.", ja: "その行を直してこの窓に戻ると、保存できるようになります。" },
  // Why what was entered wasn't saved
  reportSecretChanged: { en: "The file has changed since you opened this report, so nothing is saved yet. The description above now shows how it is. Read it again, and if it is all right, press the button once more.", ja: "この報告を開いたあとでファイルが変わったので、まだ保存していません。上の説明を今の状態に直したので、読み直して、問題なければもう一度ボタンを押してください。" },
  reportSecretChangedReplace: { en: "The file has changed since you opened this report, so nothing is saved yet. It now has a value under this name; “Replace” overwrites that value with yours.", ja: "この報告を開いたあとでファイルが変わったので、まだ保存していません。今はこの名前に値が入っています。「置き換える」を押すと、その値は消えて、入力した値になります。" },
  reportSecretFailed: { en: "Couldn’t save. The file is as it was, and your value is still here. Try again. If it keeps failing, write the value into the file in an editor.", ja: "保存できませんでした。ファイルは元のままで、入力した値もここに残っています。もう一度試してください。何度も失敗するときは、エディタでファイルに書いてください。" },
  reportSecretLineBreak: { en: "A value with a line break in it can’t be saved. Copy the value alone and paste it again.", ja: "途中で改行している値は保存できません。値だけをコピーして、もう一度貼り付けてください。" },
  reportSecretControlCharacter: { en: "This has an invisible control character in it, so it can’t be saved. Copy the value again.", ja: "目に見えない制御文字が混ざっているので、保存できません。値をコピーし直してください。" },
  reportSecretEndsInBackslash: { en: "A value ending in \\ can’t be saved, as some programs would read the next line wrongly.", ja: "\\ で終わる値は保存できません。次の行まで間違って読むプログラムがあるためです。" },
  reportSecretNoCommonForm: { en: "This value has both ' and $CHARS$ in it. Programs don’t agree on how to read such a value, so it can’t be saved from here. If you can get a new one, get one without these characters. If not, write it into the file in an editor, and ask the AI to check that it is read correctly.", ja: "この値には ' と $CHARS$ の両方があります。プログラムによって読み方が変わるので、ここからは保存できません。新しい値を発行できるなら、これらの文字がどれも入らない値にしてください。変えられないときは、エディタでファイルに書いて、正しく読めるかを AI に確かめてもらってください。" },
  // Sending with something entered and not saved
  reportSecretReplaceAsk: { en: "Replace what is in the file now?", ja: "ファイルに今ある値を置き換えますか？" },
  reportSecretReplaceDetail: { en: "What you entered isn’t saved yet. The file already has a value under each name below, and once replaced, the old value can’t be brought back. The value isn’t sent to the AI. To go on without replacing, go back and empty the field.", ja: "入力した値は、まだ保存していません。次の名前にはもう値が入っていて、置き換えると元の値には戻せません。値は AI に送りません。置き換えずに進めるときは、戻って欄を空にしてください。" },
  reportSecretGoBack: { en: "Go back", ja: "戻る" },
  reportSecretReplaceDo: { en: "Replace and send", ja: "置き換えて AI に送る" },
  reportSecretReplaceRead: { en: "Replace, tell the AI and close", ja: "置き換えて、読んだと伝えて閉じる" },
  reportSecretReplaceCloseRequest: { en: "Replace and ask to close", ja: "置き換えて、終了リクエストを送る" },
  reportSecretNotSent: { en: "Not sent yet, because “$LABEL$” couldn’t be saved. The reason is shown at that field. Correct the value, or empty the field, and press the button again.", ja: "「$LABEL$」を保存できなかったので、まだ送っていません。その欄に出ている理由を見て直すか、欄を空にしてから、もう一度ボタンを押してください。" },
  // Above "Send to AI" while nothing is written, in a report with such fields
  reportSecretSendHintEmpty: { en: "Enter a value, write a comment or attach a file to send (the value itself isn’t sent to the AI)", ja: "値を入力するか、コメントを書くか、ファイルを添付すると送れます（値そのものは AI に送りません）" },
  reportSecretReadEntered: { en: "Pressing this first saves the value you entered to the file (it isn’t sent to the AI)", ja: "押すと、入力した値を先にファイルに保存します（AI には送りません）" },
  reportSecretWithdrawnDetail: { en: "You can still save values to the files. To tell the AI, press “Copy all” and paste what it copies into your conversation with the AI (it doesn’t include the values you entered).", ja: "ファイルへの保存は、まだできます。AI に伝えるには、「すべてコピー」を押して、AI との会話に貼ってください（入力した値は入りません）。" },
  // Closing with something saved or entered
  reportSecretCloseAsk: { en: "Close this report?", ja: "この報告を閉じますか？" },
  reportSecretCloseDetail: { en: "Closing ends this report.", ja: "閉じると、この報告は終わります。" },
  reportSecretCloseEntered: { en: "Values you entered and haven’t saved will be lost.", ja: "入力して、まだ保存していない値は消えます。" },
  reportSecretCloseSaved: { en: "Values you saved stay in their files, and the AI is told that they were saved.", ja: "保存した値はファイルに残り、保存したことは AI に伝わります。" },
  reportSecretWithdrawnSaved: { en: "Values you saved stay in their files. The AI is no longer waiting, so tell it that they were saved: “Copy all” gives you text to paste.", ja: "保存した値はファイルに残ります。AI はもう待っていないので、保存したことは伝わりません。伝えるには「すべてコピー」を押して、AI との会話に貼ってください。" },
  // A line each in "Copy all"
  reportSecretCopySaved: { en: "$LABEL$: saved as $KEY$ in $FILE$", ja: "$LABEL$: $FILE$ の $KEY$ に保存しました" },
  reportSecretCopyMissing: { en: "$LABEL$: not saved ($KEY$ in $FILE$)", ja: "$LABEL$: まだ保存していません（$FILE$ の $KEY$）" },
};
