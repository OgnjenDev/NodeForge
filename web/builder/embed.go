// Package builderui embeds the editor interface.
package builderui

import "embed"

//go:embed index.html logo.png css js
var Files embed.FS
