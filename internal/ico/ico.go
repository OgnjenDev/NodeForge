// Package ico turns user images (ICO, PNG, JPG, GIF, BMP) into Windows icons.
package ico

import (
	"bytes"
	"encoding/binary"
	"errors"
	"image"
	"image/color"
	_ "image/gif"
	_ "image/jpeg"
	"image/png"

	"nodeforge/internal/pefile"
)

var le = binary.LittleEndian

// Image is one size inside an icon.
type Image struct {
	W, H   int
	Planes uint16
	Bits   uint16
	Data   []byte
}

var sizes = []int{16, 24, 32, 48, 64, 128, 256}

// Load parses an .ico file or converts a picture into a multi-size icon.
func Load(data []byte) ([]Image, error) {
	if len(data) > 6 && le.Uint16(data) == 0 && le.Uint16(data[2:]) == 1 {
		return parseICO(data)
	}
	var src image.Image
	var err error
	if len(data) > 2 && string(data[:2]) == "BM" {
		src, err = decodeBMP(data)
	} else {
		cfg, _, cerr := image.DecodeConfig(bytes.NewReader(data))
		if cerr != nil {
			return nil, errors.New("unsupported icon image: " + cerr.Error())
		}
		if cfg.Width > 4096 || cfg.Height > 4096 {
			return nil, errors.New("icon image is larger than 4096 pixels")
		}
		src, _, err = image.Decode(bytes.NewReader(data))
	}
	if err != nil {
		return nil, errors.New("unsupported icon image: " + err.Error())
	}
	var out []Image
	for _, s := range sizes {
		var buf bytes.Buffer
		if err := png.Encode(&buf, resize(src, s)); err != nil {
			return nil, err
		}
		out = append(out, Image{W: s, H: s, Planes: 1, Bits: 32, Data: buf.Bytes()})
	}
	return out, nil
}

func parseICO(d []byte) ([]Image, error) {
	n := int(le.Uint16(d[4:]))
	if n == 0 || n > 64 || 6+16*n > len(d) {
		return nil, errors.New("damaged .ico file")
	}
	var out []Image
	for i := 0; i < n; i++ {
		e := d[6+16*i:]
		size, off := int(le.Uint32(e[8:])), int(le.Uint32(e[12:]))
		if size <= 0 || off < 0 || off+size > len(d) {
			return nil, errors.New("damaged .ico file")
		}
		w, h := int(e[0]), int(e[1])
		if w == 0 {
			w = 256
		}
		if h == 0 {
			h = 256
		}
		out = append(out, Image{W: w, H: h, Planes: le.Uint16(e[4:]), Bits: le.Uint16(e[6:]), Data: d[off : off+size]})
	}
	return out, nil
}

// resize scales src to fit a square of size s (area averaging, aspect preserved).
func resize(src image.Image, s int) *image.NRGBA {
	b := src.Bounds()
	sw, sh := b.Dx(), b.Dy()
	m := sw
	if sh > m {
		m = sh
	}
	dw, dh := max(1, sw*s/m), max(1, sh*s/m)
	ox, oy := (s-dw)/2, (s-dh)/2
	dst := image.NewNRGBA(image.Rect(0, 0, s, s))
	for y := 0; y < dh; y++ {
		y0, y1 := y*sh/dh, max((y+1)*sh/dh, y*sh/dh+1)
		for x := 0; x < dw; x++ {
			x0, x1 := x*sw/dw, max((x+1)*sw/dw, x*sw/dw+1)
			var r, g, bl, a, n uint64
			for yy := y0; yy < y1; yy++ {
				for xx := x0; xx < x1; xx++ {
					cr, cg, cb, ca := src.At(b.Min.X+xx, b.Min.Y+yy).RGBA()
					r, g, bl, a, n = r+uint64(cr), g+uint64(cg), bl+uint64(cb), a+uint64(ca), n+1
				}
			}
			c := color.RGBA64{uint16(r / n), uint16(g / n), uint16(bl / n), uint16(a / n)}
			dst.Set(ox+x, oy+y, c)
		}
	}
	return dst
}

// decodeBMP reads uncompressed 8, 24 and 32 bit bitmaps.
func decodeBMP(d []byte) (image.Image, error) {
	if len(d) < 54 {
		return nil, errors.New("damaged BMP")
	}
	off, hsize := int(le.Uint32(d[10:])), int(le.Uint32(d[14:]))
	w, h := int(int32(le.Uint32(d[18:]))), int(int32(le.Uint32(d[22:])))
	bits, comp := int(le.Uint16(d[28:])), le.Uint32(d[30:])
	topDown := h < 0
	if h < 0 {
		h = -h
	}
	if w <= 0 || h <= 0 || w > 4096 || h > 4096 || (comp != 0 && !(comp == 3 && bits == 32)) || (bits != 8 && bits != 24 && bits != 32) {
		return nil, errors.New("only uncompressed 8/24/32-bit BMP icons are supported")
	}
	stride := (w*bits + 31) / 32 * 4
	if off < 0 || off+stride*h > len(d) {
		return nil, errors.New("damaged BMP")
	}
	img := image.NewNRGBA(image.Rect(0, 0, w, h))
	pal := 14 + hsize
	for y := 0; y < h; y++ {
		row := y
		if !topDown {
			row = h - 1 - y
		}
		line := d[off+row*stride:]
		for x := 0; x < w; x++ {
			var p []byte
			if bits == 8 {
				i := pal + int(line[x])*4
				if i+3 > len(d) {
					return nil, errors.New("damaged BMP palette")
				}
				p = d[i:]
			} else {
				p = line[x*bits/8:]
			}
			img.SetNRGBA(x, y, color.NRGBA{p[2], p[1], p[0], 255})
		}
	}
	return img, nil
}

// Resources converts an icon into PE resources (RT_ICON entries and one group).
func Resources(imgs []Image) []pefile.Resource {
	var res []pefile.Resource
	group := make([]byte, 6+14*len(imgs))
	le.PutUint16(group[2:], 1)
	le.PutUint16(group[4:], uint16(len(imgs)))
	for i, im := range imgs {
		id := uint16(i + 1)
		e := group[6+14*i:]
		e[0], e[1] = byte(im.W), byte(im.H)
		le.PutUint16(e[4:], im.Planes)
		le.PutUint16(e[6:], im.Bits)
		le.PutUint32(e[8:], uint32(len(im.Data)))
		le.PutUint16(e[12:], id)
		res = append(res, pefile.Resource{Type: pefile.RTIcon, ID: id, Data: im.Data})
	}
	return append(res, pefile.Resource{Type: pefile.RTGroupIcon, ID: 1, Data: group})
}

// Encode writes the images as an .ico file.
func Encode(imgs []Image) []byte {
	out := make([]byte, 6+16*len(imgs))
	le.PutUint16(out[2:], 1)
	le.PutUint16(out[4:], uint16(len(imgs)))
	off := len(out)
	for i, im := range imgs {
		e := out[6+16*i:]
		e[0], e[1] = byte(im.W), byte(im.H)
		le.PutUint16(e[4:], im.Planes)
		le.PutUint16(e[6:], im.Bits)
		le.PutUint32(e[8:], uint32(len(im.Data)))
		le.PutUint32(e[12:], uint32(off))
		off += len(im.Data)
	}
	for _, im := range imgs {
		out = append(out, im.Data...)
	}
	return out
}
