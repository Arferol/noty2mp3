// Spouštěč aplikace Noty do MP3: obslouží složku "app" vedle programu
// na adrese http://127.0.0.1:<port> a otevře ji ve výchozím prohlížeči.
// Nic neinstaluje a nic neposílá do internetu.
package main

import (
	"fmt"
	"mime"
	"net"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
)

func openBrowser(url string) {
	var cmd *exec.Cmd
	switch runtime.GOOS {
	case "windows":
		cmd = exec.Command("rundll32", "url.dll,FileProtocolHandler", url)
	case "darwin":
		cmd = exec.Command("open", url)
	default:
		cmd = exec.Command("xdg-open", url)
	}
	_ = cmd.Start()
}

func findApp() string {
	candidates := []string{}
	if exe, err := os.Executable(); err == nil {
		if real, err := filepath.EvalSymlinks(exe); err == nil {
			exe = real
		}
		candidates = append(candidates, filepath.Join(filepath.Dir(exe), "app"))
	}
	if wd, err := os.Getwd(); err == nil {
		candidates = append(candidates, filepath.Join(wd, "app"))
	}
	for _, c := range candidates {
		if _, err := os.Stat(filepath.Join(c, "index.html")); err == nil {
			return c
		}
	}
	return ""
}

func main() {
	for ext, typ := range map[string]string{
		".mjs": "text/javascript", ".js": "text/javascript", ".wasm": "application/wasm",
		".json": "application/json", ".onnx": "application/octet-stream", ".sf2": "application/octet-stream",
		".whl": "application/octet-stream", ".zip": "application/zip",
	} {
		_ = mime.AddExtensionType(ext, typ)
	}
	dir := findApp()
	if dir == "" {
		fmt.Println("Nenašel jsem složku \"app\" s aplikací. Musí ležet vedle tohoto programu.")
		fmt.Println("Stiskněte Enter pro ukončení.")
		fmt.Scanln()
		os.Exit(1)
	}
	files := http.FileServer(http.Dir(dir))
	handler := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		// izolace stránky umožní rozpoznávání not na více jádrech procesoru
		w.Header().Set("Cross-Origin-Opener-Policy", "same-origin")
		w.Header().Set("Cross-Origin-Embedder-Policy", "credentialless")
		if strings.HasSuffix(r.URL.Path, "/") || strings.HasSuffix(r.URL.Path, ".html") {
			w.Header().Set("Cache-Control", "no-cache")
		}
		files.ServeHTTP(w, r)
	})
	// pevný port, ať si prohlížeč pamatuje nastavení; když je obsazený, vezme se jiný
	ln, err := net.Listen("tcp", "127.0.0.1:47317")
	if err != nil {
		ln, err = net.Listen("tcp", "127.0.0.1:0")
	}
	if err != nil {
		fmt.Println("Nepodařilo se spustit místní server:", err)
		fmt.Scanln()
		os.Exit(1)
	}
	url := fmt.Sprintf("http://%s/", ln.Addr().String())
	fmt.Println("Noty do MP3 běží na", url)
	fmt.Println("Pokud se prohlížeč neotevřel sám, zkopírujte adresu do prohlížeče.")
	fmt.Println("Aplikaci ukončíte zavřením tohoto okna.")
	openBrowser(url)
	if err := http.Serve(ln, handler); err != nil {
		fmt.Println("Chyba serveru:", err)
		fmt.Scanln()
	}
}
