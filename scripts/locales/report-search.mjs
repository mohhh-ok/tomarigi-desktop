// Searching the report (docs/design/reports.md "Keyboard shortcuts (R20)"): the search bar ⌘F opens over the report.
// Shape: Record<KeyName, Record<Locale, string>>.

export default {
  // The field's placeholder and its name for screen readers
  reportSearchLabel: {
    en: "Search the report", ja: "報告内を検索", zh_CN: "在报告中搜索", zh_TW: "在報告中搜尋", ko: "보고서에서 검색",
    es: "Buscar en el informe", es_419: "Buscar en el informe", pt_BR: "Pesquisar no relatório", pt_PT: "Pesquisar no relatório", fr: "Rechercher dans le rapport",
    de: "Im Bericht suchen", it: "Cerca nel rapporto", nl: "Zoeken in het rapport", pl: "Szukaj w raporcie", ru: "Поиск в отчёте",
    uk: "Пошук у звіті", tr: "Raporda ara", ar: "البحث في التقرير", he: "חיפוש בדוח", fa: "جستجو در گزارش",
    hi: "रिपोर्ट में खोजें", bn: "রিপোর্টে খুঁজুন", id: "Cari di laporan", ms: "Cari dalam laporan", th: "ค้นหาในรายงาน",
    vi: "Tìm trong báo cáo", fil: "Maghanap sa ulat", sv: "Sök i rapporten", no: "Søk i rapporten", da: "Søg i rapporten",
    fi: "Hae raportista", cs: "Hledat ve zprávě", el: "Αναζήτηση στην αναφορά", hu: "Keresés a jelentésben", ro: "Caută în raport",
    sk: "Hľadať v správe", bg: "Търсене в отчета", hr: "Pretraži izvješće", lt: "Ieškoti ataskaitoje", lv: "Meklēt pārskatā",
    et: "Otsi aruandest", sl: "Išči v poročilu", ca: "Cerca a l'informe",
  },
  // Which match is the current one, of how many
  reportSearchCount: {
    en: "$CURRENT$ / $TOTAL$", ja: "$CURRENT$ / $TOTAL$", zh_CN: "$CURRENT$ / $TOTAL$", zh_TW: "$CURRENT$ / $TOTAL$", ko: "$CURRENT$ / $TOTAL$",
    es: "$CURRENT$ / $TOTAL$", es_419: "$CURRENT$ / $TOTAL$", pt_BR: "$CURRENT$ / $TOTAL$", pt_PT: "$CURRENT$ / $TOTAL$", fr: "$CURRENT$ / $TOTAL$",
    de: "$CURRENT$ / $TOTAL$", it: "$CURRENT$ / $TOTAL$", nl: "$CURRENT$ / $TOTAL$", pl: "$CURRENT$ / $TOTAL$", ru: "$CURRENT$ / $TOTAL$",
    uk: "$CURRENT$ / $TOTAL$", tr: "$CURRENT$ / $TOTAL$", ar: "$CURRENT$ / $TOTAL$", he: "$CURRENT$ / $TOTAL$", fa: "$CURRENT$ / $TOTAL$",
    hi: "$CURRENT$ / $TOTAL$", bn: "$CURRENT$ / $TOTAL$", id: "$CURRENT$ / $TOTAL$", ms: "$CURRENT$ / $TOTAL$", th: "$CURRENT$ / $TOTAL$",
    vi: "$CURRENT$ / $TOTAL$", fil: "$CURRENT$ / $TOTAL$", sv: "$CURRENT$ / $TOTAL$", no: "$CURRENT$ / $TOTAL$", da: "$CURRENT$ / $TOTAL$",
    fi: "$CURRENT$ / $TOTAL$", cs: "$CURRENT$ / $TOTAL$", el: "$CURRENT$ / $TOTAL$", hu: "$CURRENT$ / $TOTAL$", ro: "$CURRENT$ / $TOTAL$",
    sk: "$CURRENT$ / $TOTAL$", bg: "$CURRENT$ / $TOTAL$", hr: "$CURRENT$ / $TOTAL$", lt: "$CURRENT$ / $TOTAL$", lv: "$CURRENT$ / $TOTAL$",
    et: "$CURRENT$ / $TOTAL$", sl: "$CURRENT$ / $TOTAL$", ca: "$CURRENT$ / $TOTAL$",
  },
  // Nothing in the report matches what is typed
  reportSearchNone: {
    en: "No results", ja: "0 件", zh_CN: "无结果", zh_TW: "沒有結果", ko: "결과 없음",
    es: "Sin resultados", es_419: "Sin resultados", pt_BR: "Nenhum resultado", pt_PT: "Sem resultados", fr: "Aucun résultat",
    de: "Keine Treffer", it: "Nessun risultato", nl: "Geen resultaten", pl: "Brak wyników", ru: "Ничего не найдено",
    uk: "Нічого не знайдено", tr: "Sonuç yok", ar: "لا نتائج", he: "אין תוצאות", fa: "نتیجه‌ای نیست",
    hi: "कोई परिणाम नहीं", bn: "কোনো ফলাফল নেই", id: "Tidak ada hasil", ms: "Tiada hasil", th: "ไม่พบผลลัพธ์",
    vi: "Không có kết quả", fil: "Walang resulta", sv: "Inga träffar", no: "Ingen treff", da: "Ingen resultater",
    fi: "Ei tuloksia", cs: "Žádné výsledky", el: "Κανένα αποτέλεσμα", hu: "Nincs találat", ro: "Niciun rezultat",
    sk: "Žiadne výsledky", bg: "Няма резултати", hr: "Nema rezultata", lt: "Rezultatų nėra", lv: "Nav rezultātu",
    et: "Tulemusi pole", sl: "Ni zadetkov", ca: "Cap resultat",
  },
  // The previous and next match (the buttons' names)
  reportSearchPrev: {
    en: "Previous match", ja: "前の一致へ", zh_CN: "上一个匹配", zh_TW: "上一個相符項目", ko: "이전 결과",
    es: "Coincidencia anterior", es_419: "Coincidencia anterior", pt_BR: "Resultado anterior", pt_PT: "Resultado anterior", fr: "Résultat précédent",
    de: "Vorheriger Treffer", it: "Risultato precedente", nl: "Vorige overeenkomst", pl: "Poprzedni wynik", ru: "Предыдущее совпадение",
    uk: "Попередній збіг", tr: "Önceki eşleşme", ar: "التطابق السابق", he: "התאמה קודמת", fa: "مورد قبلی",
    hi: "पिछला मिलान", bn: "আগের মিল", id: "Hasil sebelumnya", ms: "Padanan sebelumnya", th: "รายการก่อนหน้า",
    vi: "Kết quả trước", fil: "Nakaraang tugma", sv: "Föregående träff", no: "Forrige treff", da: "Forrige resultat",
    fi: "Edellinen osuma", cs: "Předchozí shoda", el: "Προηγούμενο αποτέλεσμα", hu: "Előző találat", ro: "Rezultatul anterior",
    sk: "Predchádzajúca zhoda", bg: "Предишно съвпадение", hr: "Prethodni rezultat", lt: "Ankstesnis atitikmuo", lv: "Iepriekšējā atbilstība",
    et: "Eelmine vaste", sl: "Prejšnji zadetek", ca: "Coincidència anterior",
  },
  reportSearchNext: {
    en: "Next match", ja: "次の一致へ", zh_CN: "下一个匹配", zh_TW: "下一個相符項目", ko: "다음 결과",
    es: "Coincidencia siguiente", es_419: "Coincidencia siguiente", pt_BR: "Próximo resultado", pt_PT: "Resultado seguinte", fr: "Résultat suivant",
    de: "Nächster Treffer", it: "Risultato successivo", nl: "Volgende overeenkomst", pl: "Następny wynik", ru: "Следующее совпадение",
    uk: "Наступний збіг", tr: "Sonraki eşleşme", ar: "التطابق التالي", he: "ההתאמה הבאה", fa: "مورد بعدی",
    hi: "अगला मिलान", bn: "পরের মিল", id: "Hasil berikutnya", ms: "Padanan seterusnya", th: "รายการถัดไป",
    vi: "Kết quả tiếp theo", fil: "Susunod na tugma", sv: "Nästa träff", no: "Neste treff", da: "Næste resultat",
    fi: "Seuraava osuma", cs: "Další shoda", el: "Επόμενο αποτέλεσμα", hu: "Következő találat", ro: "Rezultatul următor",
    sk: "Ďalšia zhoda", bg: "Следващо съвпадение", hr: "Sljedeći rezultat", lt: "Kitas atitikmuo", lv: "Nākamā atbilstība",
    et: "Järgmine vaste", sl: "Naslednji zadetek", ca: "Coincidència següent",
  },
  // The report windows' text size (⌘+ / ⌘− / ⌘0), as the settings file's change notices name it; not on the screen
  reportsTextSizeLabel: {
    en: "Text size of report windows", ja: "報告の文字の大きさ", zh_CN: "报告窗口的文字大小", zh_TW: "報告視窗的文字大小", ko: "보고서 창의 글자 크기",
    es: "Tamaño del texto de los informes", es_419: "Tamaño del texto de los informes", pt_BR: "Tamanho do texto dos relatórios", pt_PT: "Tamanho do texto dos relatórios", fr: "Taille du texte des rapports",
    de: "Textgröße der Berichtsfenster", it: "Dimensione del testo dei report", nl: "Tekstgrootte van rapportvensters", pl: "Rozmiar tekstu raportów", ru: "Размер текста отчётов",
    uk: "Розмір тексту звітів", tr: "Rapor pencerelerinin yazı boyutu", ar: "حجم نص نوافذ التقارير", he: "גודל הטקסט בחלונות הדוחות", fa: "اندازهٔ متن پنجره‌های گزارش",
    hi: "रिपोर्ट विंडो के टेक्स्ट का आकार", bn: "রিপোর্ট উইন্ডোর লেখার আকার", id: "Ukuran teks jendela laporan", ms: "Saiz teks tetingkap laporan", th: "ขนาดตัวอักษรของหน้าต่างรายงาน",
    vi: "Cỡ chữ của cửa sổ báo cáo", fil: "Laki ng teksto ng mga window ng ulat", sv: "Textstorlek i rapportfönster", no: "Tekststørrelse i rapportvinduer", da: "Tekststørrelse i rapportvinduer",
    fi: "Raporttiikkunoiden tekstikoko", cs: "Velikost textu oken zpráv", el: "Μέγεθος κειμένου στα παράθυρα αναφορών", hu: "A jelentésablakok szövegmérete", ro: "Dimensiunea textului ferestrelor de raport",
    sk: "Veľkosť textu okien správ", bg: "Размер на текста в прозорците на отчетите", hr: "Veličina teksta u prozorima izvješća", lt: "Ataskaitų langų teksto dydis", lv: "Pārskatu logu teksta lielums",
    et: "Aruandeakende teksti suurus", sl: "Velikost besedila v oknih poročil", ca: "Mida del text de les finestres d'informe",
  },
  reportSearchClose: {
    en: "Close search", ja: "検索を閉じる", zh_CN: "关闭搜索", zh_TW: "關閉搜尋", ko: "검색 닫기",
    es: "Cerrar la búsqueda", es_419: "Cerrar la búsqueda", pt_BR: "Fechar a pesquisa", pt_PT: "Fechar a pesquisa", fr: "Fermer la recherche",
    de: "Suche schließen", it: "Chiudi la ricerca", nl: "Zoeken sluiten", pl: "Zamknij wyszukiwanie", ru: "Закрыть поиск",
    uk: "Закрити пошук", tr: "Aramayı kapat", ar: "إغلاق البحث", he: "סגירת החיפוש", fa: "بستن جستجو",
    hi: "खोज बंद करें", bn: "খোঁজা বন্ধ করুন", id: "Tutup pencarian", ms: "Tutup carian", th: "ปิดการค้นหา",
    vi: "Đóng tìm kiếm", fil: "Isara ang paghahanap", sv: "Stäng sökningen", no: "Lukk søket", da: "Luk søgningen",
    fi: "Sulje haku", cs: "Zavřít hledání", el: "Κλείσιμο αναζήτησης", hu: "Keresés bezárása", ro: "Închide căutarea",
    sk: "Zavrieť hľadanie", bg: "Затваряне на търсенето", hr: "Zatvori pretraživanje", lt: "Uždaryti paiešką", lv: "Aizvērt meklēšanu",
    et: "Sulge otsing", sl: "Zapri iskanje", ca: "Tanca la cerca",
  },
};
