<div align="center">

<img src="docs/icon.png" width="96" height="96" alt="Lazypad simgesi">

# Lazypad

**Daha az oku. Lazypad; Claude Code, Codex ya da Gemini'nin anlattığını çizer, sen merak ettiğin yere tıklarsın.**

[Site](https://lazypad.purpfox.studio) · [macOS için indir](https://github.com/purplefox21/lazypad/releases/latest) · [English](README.md)

<img src="docs/demo.gif" width="560" alt="Lazypad tahtası: plan, tıklanabilen şema, izin kartı, karar ve biten cevap">

</div>

Kod yazan yapay zekâlar çok yazıyor. Lazypad yanlarına bir tahta koyar: altı paragraf yerine bir şema, değişen dosyalar, kendi kendine işaretlenen bir plan ve her soru için bir kart. Tam cevap her zaman sohbette kalır, şema da ona bağlıdır. Yani yolda bir şey kaybolmaz.

## Neler var

- **Açılan şemalar.** Bir kutuya tıkla: nedeni, tam sayılar ve cevapta geçtiği yer açılır. Şemanın dışarıda bıraktığı ne varsa hemen altında listelenir.
- **Kutudan daha derine in.** *Daha derine in*, *Daha basit anlat* ve *Örnek ver* yalnızca o kısmı sorar, cevap yeni bir şema olarak gelir.
- **Adım adım anlat.** Şema kutu kutu anlatılır, istersen sesli.
- **Her projeye bir sekme.** Oturumlar kendiliğinden görünür. Mavi çalışıyor, turuncu seni bekliyor demek.
- **Tek tıkla cevap.** İzinler, seçenekli sorular ve kararlar kart olur. Editördeki kutu da açık kalır, hangisini önce cevaplarsan o geçerli.
- **Şemadan fazlası.** Zaman çizgisi, katman, döngü, karşılaştırma, tablo, grafik, kod değişikliği ve görsel.
- **Konuşur.** Mac'indeki seslerle, İngilizce ya da Türkçe kısa notlar okur. Ne kadar konuşacağını sen seçersin, istersen kapatırsın.
- **Tahtadan yaz.** Çalışırken mesaj gönder. Claude Code boştayken de uyandırılabilir.
- Sana ihtiyaç olunca **bildirim ve Dock'ta sayı.**

## Hangileriyle çalışır

| | Claude Code | Codex (ChatGPT) | Antigravity (Gemini) |
|---|---|---|---|
| Şemalar, daha derine inme, tam cevap, dosyalar | Var | Var | Var |
| İzni tahtadan verme | Var | Var. Bir dakika sonra Codex kendisi sorar | Yok, Antigravity kendi penceresinde sorar |
| Tahtadan yazılan mesaj | Hemen, boştayken de | Çalışırken gider; boştaysa bir sonraki mesajınla | Codex ile aynı |
| Kurulumda | Ek iş yok | Codex içinde hook'lara bir kez güven | Ek iş yok |

Sohbet siteleri (claude.ai, chatgpt.com, gemini.google.com) desteklenmiyor: Mac'indeki bir programın onları takip etmesinin yolu yok.

Denenenler: Claude Code (VS Code ve terminal), Codex terminal uygulaması 0.178, Antigravity terminal uygulaması 1.5. Antigravity'nin masaüstü uygulaması aynı ayar dosyalarını okuyor ama henüz denenmedi. Codex gerçek model yerine bir taklitle denendi, GPT modellerinin ne kadar iyi çizdiği henüz belli değil.

## Kurulum

1. [Lazypad'i indir](https://github.com/purplefox21/lazypad/releases/latest), aç ve **Uygulamalar**'a sürükle.
2. Lazypad'i aç, kullandıklarını işaretle ve **Bağla**'ya bas.
3. Yeni bir oturum aç ve bir mesaj yaz. Projen tahtada görünür. Codex önce *Hooks need review* der: *Trust all and continue* seç.

macOS 13.5 ya da üstü (Apple silicon veya Intel) ve [Claude Code](https://claude.com/claude-code), Codex ya da Antigravity gerekir. Node uygulamanın içinde gelir.

**Bağla**, işaretlediğin her araca bir MCP sunucusu ve birkaç hook ekler (`~/.claude`, `~/.codex` ya da `~/.gemini/config` içinde). Her dosya değişmeden önce yedeklenir, diğer ayarların olduğu gibi kalır. Lazypad'in kendi çizim araçları sormadan çalışır; geri kalan her şey eskisi gibi sorulur. Ayarlar'da her aracın kendi **Bağlantıyı kes** düğmesi var. Yalnızca Lazypad'in oraya eklediklerini çıkarır; uygulama ve geçmişin kalır. Tamamen silmek istersen hepsinin bağlantısını kes, sonra uygulamayı sil.

<details>
<summary>Kaynaktan çalıştırmak (Mac uygulaması olmadan da olur)</summary>

```bash
git clone https://github.com/purplefox21/lazypad && cd lazypad
npm install
npm run setup       # Claude Code'a bağlar, Xcode araçları varsa uygulamayı da derler
node src/index.js connect codex gemini   # diğer ikisi
npm run uninstall   # geri alır
```

Node 22 ya da üstü gerekir. Uygulama yoksa tahta tarayıcıda açılır.

</details>

## Ne kadar çizer, ne harcar

Her mesajına, seçtiğin modu söyleyen tek bir cümle eklenir (yaklaşık 30 token).

| Mod | Tahtada | Fazladan token |
|---|---|---|
| **Görsel** (varsayılan) | Yapılı her şey, uzun cevaplardan sonra görsel özet | Çizimler ve özet için evet |
| **Dengeli** | Akış ve karşılaştırmalar, bir de özet | Biraz |
| **Metin** | Çizim isteğe bağlı, özet yok | Çok az |

Tek bir mesaj için söylemen yeter: "bunu çiz" ya da "yazıyla anlat".

`claude -p`, `codex exec`, `agy -p` ve Agent SDK ile çalışan arka plan işlerine dokunulmaz: tahtada görünmezler, çıktıları değişmez.

## Gizlilik

- Her şey Mac'inde kalır. Merkez yalnızca `127.0.0.1`'i dinler ve her bağlantı, sadece senin kullanıcının okuyabildiği bir anahtar ister (`~/.lazypad/token`).
- Hesap yok, analiz yok. Uygulama günde bir kez GitHub'a yeni sürüm var mı diye sorar; senin hakkında bir şey göndermez, bir şey indirmez.
- Tahtanın geçmişi `~/.lazypad/history.json` dosyasındadır. **Ayarlar › Geçmişi temizle** onu siler.
- Tahta internetten hiçbir şey yüklemez, çizilen sayfalarda kod çalışmaz.

## Bilmen iyi olur

- **Plan** onayı yalnızca editörden verilebilir. Tahtada planı okur ve düzeltme istersin.
- Karar kartı 10 dakika cevapsız kalırsa modele bunun onay olmadığı söylenir.
- Hook'larına güvenmediğin sürece Codex çizebilir ama Lazypad konuşmayı takip edemez. Tahta bunu sana söyler.
- Claude'u Esc ile durdurduysan ya da oturumu kapattıysan tahtadaki yazı ona ulaşamaz, kart bunu söyler.
- 4242 portu doluysa `LAZYPAD_PORT` ile başka bir port ver.

## Lisans

Kaynağı açık, satışı kapalı: MIT + [Commons Clause](https://commonsclause.com/). Kullanmak (işte de), değiştirmek ve paylaşmak serbest, satmak değil. Ayrıntılar: [LICENSE](LICENSE).

Lazypad, [purplefox](https://purpfox.studio)'un bağımsız projesidir. Anthropic, OpenAI ya da Google tarafından yapılmadı ve onaylanmadı; Claude, Codex, ChatGPT, Gemini ve Antigravity onların markalarıdır.
