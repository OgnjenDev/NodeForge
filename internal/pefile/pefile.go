// Package pefile edits 64-bit Windows executables: it adds a resource section
// (icon, version information, manifest), selects the subsystem and fixes the checksum.
package pefile

import (
	"encoding/binary"
	"errors"
	"sort"
	"unicode/utf16"
)

var le = binary.LittleEndian

const (
	RTIcon      = 3
	RTGroupIcon = 14
	RTVersion   = 16
	RTManifest  = 24
	lang        = 0x0409
)

// Resource is one entry of the resource tree (numeric type and name).
type Resource struct {
	Type, ID uint16
	Data     []byte
}

type header struct{ pe, coff, opt, sections, count int }

func parse(b []byte) (header, error) {
	var h header
	if len(b) < 0x200 || string(b[:2]) != "MZ" {
		return h, errors.New("not a Windows executable (missing MZ header)")
	}
	h.pe = int(le.Uint32(b[0x3c:]))
	if h.pe <= 0 || h.pe+264 > len(b) || string(b[h.pe:h.pe+4]) != "PE\x00\x00" {
		return h, errors.New("not a Windows executable (missing PE header)")
	}
	h.coff = h.pe + 4
	h.opt = h.coff + 20
	if le.Uint16(b[h.opt:]) != 0x20b {
		return h, errors.New("only 64-bit (PE32+) executables are supported")
	}
	h.count = int(le.Uint16(b[h.coff+2:]))
	h.sections = h.opt + int(le.Uint16(b[h.coff+16:]))
	return h, nil
}

// SetSubsystem selects a console program (a console window opens) or a GUI program.
func SetSubsystem(b []byte, console bool) error {
	h, err := parse(b)
	if err != nil {
		return err
	}
	v := uint16(2)
	if console {
		v = 3
	}
	le.PutUint16(b[h.opt+68:], v)
	return nil
}

func align(v, a uint32) uint32 { return (v + a - 1) / a * a }

// AddResources appends a .rsrc section containing res. The input must not already have resources.
func AddResources(b []byte, res []Resource) ([]byte, error) {
	h, err := parse(b)
	if err != nil {
		return nil, err
	}
	if le.Uint32(b[h.opt+128:]) != 0 {
		return nil, errors.New("executable already contains resources")
	}
	secAlign, fileAlign := le.Uint32(b[h.opt+32:]), le.Uint32(b[h.opt+36:])
	headersSize := int(le.Uint32(b[h.opt+60:]))
	newHdr := h.sections + h.count*40
	if newHdr+40 > headersSize {
		return nil, errors.New("no room for another section header")
	}
	var rva uint32
	for i := 0; i < h.count; i++ {
		s := h.sections + i*40
		vsize, va, raw := le.Uint32(b[s+8:]), le.Uint32(b[s+12:]), le.Uint32(b[s+16:])
		if raw > vsize {
			vsize = raw
		}
		if end := align(va+vsize, secAlign); end > rva {
			rva = end
		}
	}
	data := buildTree(res, rva)
	out := append([]byte(nil), b...)
	for uint32(len(out))%fileAlign != 0 {
		out = append(out, 0)
	}
	rawPtr := uint32(len(out))
	rawSize := align(uint32(len(data)), fileAlign)
	out = append(out, data...)
	out = append(out, make([]byte, int(rawSize)-len(data))...)

	sh := out[newHdr : newHdr+40]
	for i := range sh {
		sh[i] = 0
	}
	copy(sh, ".rsrc")
	le.PutUint32(sh[8:], uint32(len(data)))
	le.PutUint32(sh[12:], rva)
	le.PutUint32(sh[16:], rawSize)
	le.PutUint32(sh[20:], rawPtr)
	le.PutUint32(sh[36:], 0x40000040) // initialized data, readable
	le.PutUint16(out[h.coff+2:], uint16(h.count+1))
	le.PutUint32(out[h.opt+56:], align(rva+uint32(len(data)), secAlign))
	le.PutUint32(out[h.opt+8:], le.Uint32(out[h.opt+8:])+rawSize)
	le.PutUint32(out[h.opt+128:], rva)
	le.PutUint32(out[h.opt+132:], uint32(len(data)))
	return out, nil
}

// buildTree serializes the three-level resource directory (type / id / language).
func buildTree(res []Resource, rva uint32) []byte {
	sort.Slice(res, func(i, j int) bool {
		if res[i].Type != res[j].Type {
			return res[i].Type < res[j].Type
		}
		return res[i].ID < res[j].ID
	})
	var types []uint16
	byType := map[uint16][]int{}
	for i, r := range res {
		if len(byType[r.Type]) == 0 {
			types = append(types, r.Type)
		}
		byType[r.Type] = append(byType[r.Type], i)
	}
	dirSize := func(n int) int { return 16 + 8*n }
	off := dirSize(len(types))
	typeDir := map[uint16]int{}
	for _, t := range types {
		typeDir[t] = off
		off += dirSize(len(byType[t]))
	}
	langDir := make([]int, len(res))
	for i := range res {
		langDir[i] = off
		off += dirSize(1)
	}
	entry := make([]int, len(res))
	for i := range res {
		entry[i] = off
		off += 16
	}
	blob := make([]int, len(res))
	for i, r := range res {
		off = (off + 7) &^ 7
		blob[i] = off
		off += len(r.Data)
	}
	out := make([]byte, off)
	dir := func(at, n int) { le.PutUint16(out[at+14:], uint16(n)) }
	ent := func(at, i int, id uint32, target int, isDir bool) {
		p := at + 16 + 8*i
		le.PutUint32(out[p:], id)
		v := uint32(target)
		if isDir {
			v |= 0x80000000
		}
		le.PutUint32(out[p+4:], v)
	}
	dir(0, len(types))
	for ti, t := range types {
		ent(0, ti, uint32(t), typeDir[t], true)
		dir(typeDir[t], len(byType[t]))
		for k, i := range byType[t] {
			ent(typeDir[t], k, uint32(res[i].ID), langDir[i], true)
		}
	}
	for i, r := range res {
		dir(langDir[i], 1)
		ent(langDir[i], 0, lang, entry[i], false)
		le.PutUint32(out[entry[i]:], rva+uint32(blob[i]))
		le.PutUint32(out[entry[i]+4:], uint32(len(r.Data)))
		copy(out[blob[i]:], r.Data)
	}
	return out
}

// FixChecksum computes the PE header checksum. Call it on the final file image.
func FixChecksum(b []byte) error {
	h, err := parse(b)
	if err != nil {
		return err
	}
	at := h.opt + 64
	le.PutUint32(b[at:], 0)
	var sum uint64
	for i := 0; i < len(b); i += 2 {
		var w uint16
		if i+1 < len(b) {
			w = le.Uint16(b[i:])
		} else {
			w = uint16(b[i])
		}
		sum += uint64(w)
		sum = (sum & 0xffff) + (sum >> 16)
	}
	sum = (sum & 0xffff) + (sum >> 16)
	le.PutUint32(b[at:], uint32(sum)+uint32(len(b)))
	return nil
}

func u16(s string) []byte {
	var out []byte
	for _, c := range utf16.Encode([]rune(s)) {
		out = append(out, byte(c), byte(c>>8))
	}
	return append(out, 0, 0)
}

func pad4(b []byte) []byte {
	for len(b)%4 != 0 {
		b = append(b, 0)
	}
	return b
}

// block builds one VS_VERSIONINFO node.
func block(key string, value []byte, valueLen, kind int, children ...[]byte) []byte {
	b := make([]byte, 6)
	le.PutUint16(b[2:], uint16(valueLen))
	le.PutUint16(b[4:], uint16(kind))
	b = append(b, u16(key)...)
	b = pad4(b)
	b = append(b, value...)
	for _, c := range children {
		b = pad4(b)
		b = append(b, c...)
	}
	le.PutUint16(b, uint16(len(b)))
	return b
}

// VersionInfo builds the RT_VERSION resource shown in the file's Properties dialog.
func VersionInfo(product, description, fileName string) []byte {
	fixed := make([]byte, 52)
	le.PutUint32(fixed, 0xFEEF04BD)
	le.PutUint32(fixed[4:], 0x00010000)
	le.PutUint32(fixed[8:], 0x00010000)
	le.PutUint32(fixed[16:], 0x00010000)
	le.PutUint32(fixed[24:], 0x3f)
	le.PutUint32(fixed[32:], 0x40004)
	le.PutUint32(fixed[36:], 1)
	var strs [][]byte
	for _, kv := range [][2]string{
		{"FileDescription", description}, {"FileVersion", "1.0.0.0"},
		{"InternalName", fileName}, {"OriginalFilename", fileName},
		{"ProductName", product}, {"ProductVersion", "1.0.0.0"},
	} {
		v := u16(kv[1])
		strs = append(strs, block(kv[0], v, len(v)/2, 1))
	}
	table := block("040904B0", nil, 0, 1, strs...)
	sfi := block("StringFileInfo", nil, 0, 1, table)
	tr := []byte{0x09, 0x04, 0xB0, 0x04}
	vfi := block("VarFileInfo", nil, 0, 1, block("Translation", tr, 4, 0))
	return block("VS_VERSION_INFO", fixed, len(fixed), 0, sfi, vfi)
}

// Manifest enables per-monitor DPI awareness and declares Windows 10/11 support.
const Manifest = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<assembly xmlns="urn:schemas-microsoft-com:asm.v1" manifestVersion="1.0">
  <trustInfo xmlns="urn:schemas-microsoft-com:asm.v3"><security><requestedPrivileges>
    <requestedExecutionLevel level="asInvoker" uiAccess="false"/>
  </requestedPrivileges></security></trustInfo>
  <compatibility xmlns="urn:schemas-microsoft-com:compatibility.v1"><application>
    <supportedOS Id="{8e0f7a12-bfb3-4fe8-b9a5-48fd50a15a9a}"/>
  </application></compatibility>
  <application xmlns="urn:schemas-microsoft-com:asm.v3"><windowsSettings>
    <dpiAware xmlns="http://schemas.microsoft.com/SMI/2005/WindowsSettings">true/pm</dpiAware>
    <dpiAwareness xmlns="http://schemas.microsoft.com/SMI/2016/WindowsSettings">PerMonitorV2, PerMonitor</dpiAwareness>
  </windowsSettings></application>
</assembly>
`
