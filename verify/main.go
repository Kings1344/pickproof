// Command pickproof-verify recomputes a PickProof round from public data and
// checks it against what the realm recorded. It does not trust the realm's
// winner list or the web app: it rebuilds the result from the frozen entries
// and the drand beacon, which it fetches from the drand network itself.
//
// Usage:
//
//	gnokey query vm/qeval -remote https://rpc.onyx.testnets.gno.land:443 \
//	  -data 'gno.land/r/<ns>/pickproof/v0.RoundJSON("1")' > round.txt
//	go run . -json round.txt
//
// Exit code: 0 verified, 1 failed, 3 incomplete.
package main

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"flag"
	"fmt"
	"io"
	"net/http"
	"os"
	"strconv"
	"strings"
	"time"

	"pickproof-verify/fairdraw"
)

// drand evmnet, the network the on-chain drand realm verifies.
const (
	chainHash   = "04f1e9062b8a81f848fded9c12306733282b2727ecced50032187751166ec8c3"
	genesisTime = int64(1727521075)
	period      = int64(3)
)

type round struct {
	ID          string   `json:"id"`
	Realm       string   `json:"realm"`
	State       string   `json:"state"`
	Slots       int      `json:"slots"`
	ClosedAt    int64    `json:"closedAt"`
	EntriesHash string   `json:"entriesHash"`
	NeedsDraw   bool     `json:"needsDraw"`
	RequestID   string   `json:"requestId"`
	DrandRound  uint64   `json:"drandRound"`
	Randomness  string   `json:"randomness"`
	Seed        string   `json:"seed"`
	Entries     []string `json:"entries"`
	Order       []string `json:"order"`
	SlotStates  []string `json:"slotStates"`
}

type beacon struct {
	Round      uint64 `json:"round"`
	Randomness string `json:"randomness"`
	Signature  string `json:"signature"`
}

const (
	pass           = "VALID"
	match          = "MATCH"
	fail           = "FAILED"
	incompleteWord = "INCOMPLETE"
)

var (
	failed     bool
	incomplete bool
)

func line(name, result, detail string) {
	if result == fail {
		failed = true
	}
	if result == incompleteWord {
		incomplete = true
	}
	fmt.Printf("%-28s %s", name+":", result)
	if detail != "" {
		fmt.Printf("  (%s)", detail)
	}
	fmt.Println()
}

func okWord(ok bool, good string) string {
	if ok {
		return good
	}
	return fail
}

func main() {
	jsonPath := flag.String("json", "-", "RoundJSON output (file path, or - for stdin)")
	realmAddr := flag.String("realm", "", "address of the pickproof realm (default: the one in RoundJSON)")
	api := flag.String("drand", "https://api.drand.sh", "drand HTTP endpoint")
	offline := flag.Bool("offline", false, "skip fetching the drand beacon")
	flag.Parse()

	raw, err := readInput(*jsonPath)
	if err != nil {
		fatal(err)
	}
	var r round
	if err := json.Unmarshal([]byte(raw), &r); err != nil {
		fatal(fmt.Errorf("parse RoundJSON: %w", err))
	}
	if *realmAddr == "" {
		*realmAddr = r.Realm
	}

	fmt.Println("PICKPROOF DRAW VERIFICATION")
	fmt.Printf("Round ID: %s   State: %s   Entries: %d   Slots: %d\n\n", r.ID, r.State, len(r.Entries), r.Slots)

	if r.EntriesHash == "" {
		line("Participant list", incompleteWord, "round not closed yet")
		done()
		return
	}

	seen := map[string]bool{}
	dup := false
	for _, e := range r.Entries {
		dup = dup || seen[e]
		seen[e] = true
	}
	line("Participant list", okWord(!dup, pass), "no duplicate addresses")

	h := fairdraw.EntriesHash(r.Entries)
	line("Participant commitment", okWord(hex.EncodeToString(h[:]) == r.EntriesHash, pass), "")

	if r.State == "Cancelled" && len(r.Order) == 0 {
		line("Draw", incompleteWord, "round was cancelled before a draw; nothing to recompute")
		done()
		return
	}

	if !r.NeedsDraw {
		same := len(r.Order) == len(r.Entries)
		for i := range r.Order {
			same = same && r.Order[i] == r.Entries[i]
		}
		line("Winner selection", okWord(same, match), "no draw needed: entries <= slots, order = registration order")
		done()
		return
	}

	if r.Randomness == "" {
		line("Randomness proof", incompleteWord, "drand round "+strconv.FormatUint(r.DrandRound, 10)+" not delivered yet")
		done()
		return
	}
	rnd, err := hex.DecodeString(r.Randomness)
	if err != nil || len(rnd) != 32 {
		line("Randomness format", fail, "randomness is not 32 bytes of hex")
		done()
		return
	}

	published := genesisTime + int64(r.DrandRound-1)*period
	line("Randomness timing", okWord(published > r.ClosedAt, pass),
		fmt.Sprintf("entries froze %s, drand round %d published %s", ts(r.ClosedAt), r.DrandRound, ts(published)))

	switch {
	case *offline:
		line("Randomness proof", incompleteWord, "skipped (-offline)")
	case *realmAddr == "":
		line("Randomness proof", incompleteWord, "realm address unknown: pass -realm")
	default:
		b, err := fetchBeacon(*api, r.DrandRound)
		if err != nil {
			line("Randomness proof", incompleteWord, "could not fetch drand beacon: "+err.Error())
			break
		}
		sig, _ := hex.DecodeString(b.Signature)
		sigHash := sha256.Sum256(sig)
		consistent := hex.EncodeToString(sigHash[:]) == b.Randomness && b.Round == r.DrandRound
		beaconBytes, _ := hex.DecodeString(b.Randomness)
		// r/drand.Get = sha256(beacon || requester || ":" || requestID).
		// A false realm address cannot help a cheater: the value would not match.
		derived := sha256.Sum256(append(beaconBytes, []byte(*realmAddr+":"+r.RequestID)...))
		line("Randomness proof", okWord(consistent && hex.EncodeToString(derived[:]) == r.Randomness, pass),
			"on-chain value = drand network beacon for this round and request (BLS signature was checked on-chain by r/drand)")
	}

	var rnd32 [32]byte
	copy(rnd32[:], rnd)
	res := fairdraw.Draw(rnd32, r.ID, r.Entries, r.Slots)
	line("Seed derivation", okWord(hex.EncodeToString(res.Seed[:]) == r.Seed, pass), "")

	winners, waitlist := res.Winners(), res.Waitlist()
	line("Winner selection", okWord(prefixEqual(r.Order, 0, winners), match), "")
	line("Waitlist selection", okWord(prefixEqual(r.Order, len(winners), waitlist) && len(r.Order) == len(res.Ordered), match), "")

	fmt.Println("\nRecomputed order (first " + strconv.Itoa(r.Slots) + " offered first; promotions follow this order):")
	for i, a := range res.Ordered {
		state := ""
		if i < len(r.SlotStates) {
			state = r.SlotStates[i]
		}
		fmt.Printf("  %3d  %s  %s\n", i+1, a, state)
	}
	done()
}

func prefixEqual(order []string, from int, want []string) bool {
	if from+len(want) > len(order) {
		return false
	}
	for i, w := range want {
		if order[from+i] != w {
			return false
		}
	}
	return true
}

// readInput accepts raw JSON or gnokey's qeval output: ("{...}" string).
func readInput(path string) (string, error) {
	var data []byte
	var err error
	if path == "-" {
		data, err = io.ReadAll(os.Stdin)
	} else {
		data, err = os.ReadFile(path)
	}
	if err != nil {
		return "", err
	}
	s := strings.TrimSpace(string(data))
	if i := strings.Index(s, "data: "); i >= 0 {
		s = strings.TrimSpace(s[i+len("data: "):])
	}
	if strings.HasPrefix(s, "(") {
		end := strings.LastIndex(s, " string)")
		if end < 0 {
			return "", fmt.Errorf("unrecognised qeval output")
		}
		s, err = strconv.Unquote(strings.TrimSpace(s[1:end]))
		if err != nil {
			return "", fmt.Errorf("unquote qeval output: %w", err)
		}
	}
	return s, nil
}

func fetchBeacon(api string, n uint64) (beacon, error) {
	var b beacon
	c := &http.Client{Timeout: 15 * time.Second}
	resp, err := c.Get(fmt.Sprintf("%s/%s/public/%d", strings.TrimRight(api, "/"), chainHash, n))
	if err != nil {
		return b, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		return b, fmt.Errorf("drand returned %s", resp.Status)
	}
	err = json.NewDecoder(resp.Body).Decode(&b)
	return b, err
}

func ts(unix int64) string {
	return time.Unix(unix, 0).UTC().Format("2006-01-02 15:04:05 UTC")
}

func done() {
	fmt.Println()
	switch {
	case failed:
		fmt.Println("FINAL RESULT: FAILED. Do not trust this round's result.")
		os.Exit(1)
	case incomplete:
		fmt.Println("FINAL RESULT: INCOMPLETE. The checks that ran passed; see the lines above.")
		os.Exit(3)
	}
	fmt.Println("FINAL RESULT: VERIFIED")
}

func fatal(err error) {
	fmt.Fprintln(os.Stderr, "error:", err)
	os.Exit(2)
}
