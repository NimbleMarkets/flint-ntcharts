package raster

import (
	"encoding/json"
	"errors"
	"math"
	"os"
	"reflect"
	"strings"
	"testing"
)

func fixture(t *testing.T, name string) []byte {
	t.Helper()
	b, err := os.ReadFile("testdata/" + name + ".json")
	if err != nil {
		t.Fatal(err)
	}
	return b
}

func decode(t *testing.T, raw []byte) map[string]any {
	t.Helper()
	var m map[string]any
	if err := json.Unmarshal(raw, &m); err != nil {
		t.Fatalf("not JSON: %v\n%s", err, raw)
	}
	return m
}

func TestSanitize(t *testing.T) {
	t.Run("trims scatter points to their numeric prefix", func(t *testing.T) {
		in := `{"series":[{"type":"scatter","data":[[1,2,"Low"],[3,4,"High"]]}]}`
		got := decode(t, Sanitize([]byte(in)))
		data := got["series"].([]any)[0].(map[string]any)["data"].([]any)
		for i, want := range [][2]float64{{1, 2}, {3, 4}} {
			p := data[i].([]any)
			if len(p) != 2 || p[0] != want[0] || p[1] != want[1] {
				t.Fatalf("point %d = %v, want %v", i, p, want)
			}
		}
	})
	t.Run("turns a leading date string into epoch milliseconds", func(t *testing.T) {
		in := `{"series":[{"type":"line","data":[["2026-01-01",5],["2026-02-01T00:00:00Z",6]]}]}`
		got := decode(t, Sanitize([]byte(in)))
		data := got["series"].([]any)[0].(map[string]any)["data"].([]any)
		if x := data[0].([]any)[0]; x != float64(1767225600000) {
			t.Fatalf("2026-01-01 -> %v", x)
		}
		if x := data[1].([]any)[0]; x != float64(1769904000000) {
			t.Fatalf("2026-02-01 -> %v", x)
		}
	})
	t.Run("pie radius array becomes its outer radius", func(t *testing.T) {
		in := `{"series":[{"type":"pie","radius":["40%","70%"],"data":[]}]}`
		got := decode(t, Sanitize([]byte(in)))
		if r := got["series"].([]any)[0].(map[string]any)["radius"]; r != "70%" {
			t.Fatalf("radius = %v", r)
		}
	})
	t.Run("pie numeric radius becomes a string", func(t *testing.T) {
		in := `{"series":[{"type":"pie","radius":80,"data":[]}]}`
		got := decode(t, Sanitize([]byte(in)))
		if r := got["series"].([]any)[0].(map[string]any)["radius"]; r != "80" {
			t.Fatalf("radius = %v", r)
		}
	})
	t.Run("legend position middle becomes center; named entries become names", func(t *testing.T) {
		in := `{"legend":{"left":"middle","data":[{"name":"a"},"b"]},"series":[]}`
		lg := decode(t, Sanitize([]byte(in)))["legend"].(map[string]any)
		if lg["left"] != "center" {
			t.Fatalf("left = %v", lg["left"])
		}
		if d := lg["data"].([]any); d[0] != "a" || d[1] != "b" {
			t.Fatalf("data = %v", d)
		}
	})
	t.Run("leaves input it cannot parse untouched", func(t *testing.T) {
		in := []byte(`{not json`)
		if got := Sanitize(in); string(got) != string(in) {
			t.Fatalf("changed: %s", got)
		}
	})
	t.Run("drops a leading category name, keeping the values", func(t *testing.T) {
		in := `{"series":[{"type":"bar","data":[["Q1",5],["Q2",7]]}]}`
		data := decode(t, Sanitize([]byte(in)))["series"].([]any)[0].(map[string]any)["data"].([]any)
		for i, want := range []float64{5, 7} {
			if p := data[i].([]any); len(p) != 1 || p[0] != want {
				t.Fatalf("point %d = %v, want [%v]", i, p, want)
			}
		}
	})
}

// ECharts puts zero on a value axis unless the axis sets scale: true; go-analyze
// fits the axis to the data, so a bar at the data's minimum draws as nothing.
func TestSanitizeIncludesZero(t *testing.T) {
	axis := func(t *testing.T, in, key string) map[string]any {
		t.Helper()
		got := decode(t, Sanitize([]byte(in)))
		switch a := got[key].(type) {
		case map[string]any:
			return a
		case []any:
			return a[0].(map[string]any)
		}
		t.Fatalf("%s missing: %v", key, got)
		return nil
	}
	bars := `"series":[{"type":"bar","data":[48.5,61,39.9,30]}]`
	for name, tc := range map[string]struct {
		in, key  string
		min, max any
	}{
		"positive bars start at zero": {
			`{"xAxis":{"type":"category"},"yAxis":{"type":"value","scale":false},` + bars + `}`, "yAxis", 0.0, nil},
		"the y axis is a value axis by default": {
			`{"xAxis":{"type":"category"},"yAxis":{},` + bars + `}`, "yAxis", 0.0, nil},
		"negative bars end at zero": {
			`{"xAxis":{"type":"category"},"yAxis":{"type":"value"},"series":[{"type":"bar","data":[-3,-8]}]}`, "yAxis", nil, 0.0},
		"mixed signs already span zero": {
			`{"xAxis":{"type":"category"},"yAxis":{"type":"value"},"series":[{"type":"bar","data":[-3,8]}]}`, "yAxis", nil, nil},
		"scale true keeps the fitted range": {
			`{"xAxis":{"type":"category"},"yAxis":{"type":"value","scale":true},` + bars + `}`, "yAxis", nil, nil},
		"an explicit min wins": {
			`{"xAxis":{"type":"category"},"yAxis":{"type":"value","min":20},` + bars + `}`, "yAxis", 20.0, nil},
		"horizontal bars use the x axis": {
			`{"yAxis":{"type":"category"},"xAxis":{"type":"value"},` + bars + `}`, "xAxis", 0.0, nil},
		"points use their own dimension": {
			`{"xAxis":{"type":"value"},"yAxis":[{"type":"value"}],"series":[{"type":"scatter","data":[[-5,2],[3,4]]}]}`, "yAxis", 0.0, nil},
		"a series counts only on its own axis": {
			`{"xAxis":{"type":"category"},"yAxis":[{"type":"value"},{"type":"value"}],"series":[{"type":"bar","data":[5,6]},{"type":"line","yAxisIndex":1,"data":[-1,2]}]}`, "yAxis", 0.0, nil},
		"a time axis is left alone": {
			`{"xAxis":{"type":"time"},"yAxis":{"type":"value"},"series":[{"type":"line","data":[[1767225600000,5]]}]}`, "xAxis", nil, nil},
	} {
		t.Run(name, func(t *testing.T) {
			a := axis(t, tc.in, tc.key)
			if a["min"] != tc.min || a["max"] != tc.max {
				t.Fatalf("min, max = %v, %v; want %v, %v", a["min"], a["max"], tc.min, tc.max)
			}
		})
	}
	t.Run("the x value axis of a scatter includes zero too", func(t *testing.T) {
		in := `{"xAxis":{"type":"value"},"yAxis":{"type":"value"},"series":[{"type":"scatter","data":[[5,-2],[3,-4]]}]}`
		got := decode(t, Sanitize([]byte(in)))
		if x, y := got["xAxis"].(map[string]any), got["yAxis"].(map[string]any); x["min"] != 0.0 || y["max"] != 0.0 {
			t.Fatalf("xAxis %v, yAxis %v", x, y)
		}
	})
}

// go-analyze has no time axis: it reads a [time, value] point's time as the
// value. Sanitize makes the axis categories of the times, in order, and
// lines each series up on them.
func TestSanitizeTimeAxisBecomesCategories(t *testing.T) {
	in := `{"xAxis":{"type":"time","axisLabel":{"formatter":"{MMM} {dd}"}},"yAxis":{"type":"value"},"series":[` +
		`{"type":"line","name":"a","data":[["2026-06-30",131],["2026-03-31",215]]},` +
		`{"type":"line","name":"b","data":[[1774915200000,88.4],["2026-09-30T12:00:00Z",7]]}]}`
	got := decode(t, Sanitize([]byte(in)))
	x := got["xAxis"].(map[string]any)
	if x["type"] != "category" {
		t.Fatalf("xAxis %v", x)
	}
	labels := x["data"].([]any)
	want := []any{"2026-03-31", "2026-06-30", "2026-09-30 12:00"}
	if len(labels) != len(want) {
		t.Fatalf("labels %v, want %v", labels, want)
	}
	for i := range want {
		if labels[i] != want[i] {
			t.Fatalf("labels %v, want %v", labels, want)
		}
	}
	if f, ok := x["axisLabel"].(map[string]any); ok && f["formatter"] != nil {
		t.Fatalf("time formatter kept: %v", f)
	}
	series := got["series"].([]any)
	// Series b has no point on 2026-06-30. Its line passes through there, 91
	// of the 183.5 days from its first point to its last.
	bridged := 88.4 + 91/183.5*(7-88.4)
	for i, want := range [][]any{{215.0, 131.0, nil}, {88.4, bridged, 7.0}} {
		data := series[i].(map[string]any)["data"].([]any)
		if len(data) != len(want) {
			t.Fatalf("series %d data %v, want %v", i, data, want)
		}
		for j := range want {
			got, isNum := data[j].(float64)
			w, wantNum := want[j].(float64)
			if isNum != wantNum || math.Abs(got-w) > 1e-9 {
				t.Fatalf("series %d data %v, want %v", i, data, want)
			}
		}
	}
	// The values axis then starts at zero as for any category chart.
	if y := got["yAxis"].(map[string]any); y["min"] != 0.0 {
		t.Fatalf("yAxis %v", y)
	}
}

func TestSanitizeTimeAxisPreservesRepeatedObservations(t *testing.T) {
	for _, kind := range []string{"line", "scatter"} {
		t.Run(kind, func(t *testing.T) {
			in := `{"xAxis":{"type":"time"},"yAxis":{"type":"value"},"series":[` +
				`{"type":"` + kind + `","data":[["2026-06-30",30],["2026-03-31",10],["2026-03-31",20]]},` +
				`{"type":"` + kind + `","data":[["2026-03-31",40],["2026-06-30",50],["2026-06-30",60],["2026-06-30",70]]}]}`
			out := Sanitize([]byte(in))
			got := decode(t, out)
			labels := got["xAxis"].(map[string]any)["data"]
			wantLabels := []any{"2026-03-31", "2026-03-31", "2026-06-30", "2026-06-30", "2026-06-30"}
			if !reflect.DeepEqual(labels, wantLabels) {
				t.Fatalf("labels %v, want %v", labels, wantLabels)
			}
			series := got["series"].([]any)
			// The second series has one point on 2026-03-31, where the first
			// has two. A scatter leaves the spare slot empty; a line passes
			// through it.
			var spare any
			if kind == "line" {
				spare = 40.0
			}
			for i, want := range [][]any{{10.0, 20.0, 30.0, nil, nil}, {40.0, spare, 50.0, 60.0, 70.0}} {
				if data := series[i].(map[string]any)["data"]; !reflect.DeepEqual(data, want) {
					t.Fatalf("series %d data %v, want %v", i, data, want)
				}
			}
			if _, err := Render(out, 640, 400); err != nil {
				t.Fatalf("render repeated timestamps: %v", err)
			}
		})
	}
}

// Lines sampled at different times share no category. Each must still be
// drawn as a line, so the slots between a series' own points carry the value
// its segment has there; an explicit null and the ends stay gaps.
func TestSanitizeTimeAxisBridgesInterleavedLines(t *testing.T) {
	in := `{"xAxis":{"type":"time"},"yAxis":{"type":"value"},"series":[` +
		`{"type":"line","name":"a","data":[["2026-01-01",10],["2026-01-03",30],["2026-01-05",50]]},` +
		`{"type":"line","name":"b","data":[["2026-01-02",2],["2026-01-04",null],["2026-01-06",6]]},` +
		`{"type":"scatter","name":"c","data":[["2026-01-01",1],["2026-01-06",1]]}]}`
	out := Sanitize([]byte(in))
	series := decode(t, out)["series"].([]any)
	for i, want := range [][]any{
		{10.0, 20.0, 30.0, 40.0, 50.0, nil},
		{nil, 2.0, nil, nil, nil, 6.0}, // its own null breaks the line
		{1.0, nil, nil, nil, nil, 1.0}, // a scatter has nothing to connect
	} {
		if data := series[i].(map[string]any)["data"]; !reflect.DeepEqual(data, want) {
			t.Errorf("series %d data %v, want %v", i, data, want)
		}
	}
	if _, err := Render([]byte(in), 640, 400); err != nil {
		t.Fatalf("render interleaved lines: %v", err)
	}
}

// A point wrapped in an object is the same point. One whose time cannot be
// read is dropped, not drawn at its value's "time".
func TestSanitizeTimeAxisPointShapes(t *testing.T) {
	in := `{"xAxis":{"type":"time"},"yAxis":{"type":"value"},"series":[{"type":"line","data":[` +
		`{"value":["2026-01-01",5],"itemStyle":{"color":"red"}},["01/05/2026",42],["2026-01-02",7]]}]}`
	got := decode(t, Sanitize([]byte(in)))
	if labels, want := got["xAxis"].(map[string]any)["data"], []any{"2026-01-01", "2026-01-02"}; !reflect.DeepEqual(labels, want) {
		t.Fatalf("labels %v, want %v", labels, want)
	}
	data := got["series"].([]any)[0].(map[string]any)["data"]
	if want := []any{5.0, 7.0}; !reflect.DeepEqual(data, want) {
		t.Fatalf("data %v, want %v", data, want)
	}
}

// Off a time axis, a wrapped point is cut down to its numbers like a bare one.
func TestSanitizeWrappedPoints(t *testing.T) {
	in := `{"xAxis":{"type":"value"},"yAxis":{"type":"value"},"series":[{"type":"scatter","data":[{"value":[1,2,"group"],"name":"p"}]}]}`
	got := decode(t, Sanitize([]byte(in)))
	item := got["series"].([]any)[0].(map[string]any)["data"].([]any)[0].(map[string]any)
	if want := []any{1.0, 2.0}; !reflect.DeepEqual(item["value"], want) || item["name"] != "p" {
		t.Fatalf("item %v", item)
	}
}

func TestRenderDrawsCharts(t *testing.T) {
	for _, name := range []string{"grouped-bar", "pie", "dates-line", "scatter-size"} {
		t.Run(name, func(t *testing.T) {
			img, err := Render(fixture(t, name), 640, 400)
			if err != nil {
				t.Fatalf("Render: %v", err)
			}
			if b := img.Bounds(); b.Dx() != 640 || b.Dy() != 400 {
				t.Fatalf("size = %v, want 640x400", b)
			}
		})
	}
}

// go-analyze renders these without an error but draws an empty plot. Render
// must say so instead of handing back a blank image.
func TestRenderRefusesBlankCharts(t *testing.T) {
	for _, name := range []string{"waterfall", "waterfall-legend", "heatmap"} {
		t.Run(name, func(t *testing.T) {
			img, err := Render(fixture(t, name), 640, 400)
			if !errors.Is(err, ErrBlank) {
				t.Fatalf("err = %v, want ErrBlank", err)
			}
			if img != nil {
				t.Fatal("a blank render must not return an image")
			}
		})
	}
}

// The legend's colour swatches are saturated too. A chart whose only colour is
// its legend is still blank, and a chart with data is not blank just because
// the legend is large.
func TestDataInkIgnoresTheLegend(t *testing.T) {
	for name, wantInk := range map[string]bool{
		"waterfall-legend": false, // legend + axes, no bars
		"grouped-bar":      true,
		"scatter-size":     true, // sparse dots
		"pie":              true,
	} {
		ink, err := dataInk(Sanitize(fixture(t, name)), 640, 400)
		if err != nil {
			t.Fatalf("%s: %v", name, err)
		}
		t.Logf("%-18s data ink %.5f", name, ink)
		if got := ink >= inkThreshold; got != wantInk {
			t.Errorf("%s: data ink %.5f -> ink=%v, want %v", name, ink, got, wantInk)
		}
	}
}

func TestRenderReportsBadOptions(t *testing.T) {
	if _, err := Render([]byte(`{nope`), 320, 200); err == nil || errors.Is(err, ErrBlank) {
		t.Fatalf("err = %v, want a parse error", err)
	}
}

func TestRenderReportsConversionErrors(t *testing.T) {
	in := []byte(`{"xAxis":{"type":"category"},"yAxis":{"type":"value"},"series":[{"type":"bar","stack":"a","data":[1,2]},{"type":"bar","stack":"b","data":[3,4]}]}`)
	img, err := Render(in, 320, 200)
	if img != nil || err == nil || !strings.Contains(err.Error(), "raster: convert ECharts option:") || !strings.Contains(err.Error(), "single stack group") {
		t.Fatalf("image=%v, err=%v; want a conversion error for multiple stack groups", img, err)
	}
}

func TestRenderRejectsDegenerateSizes(t *testing.T) {
	if _, err := Render(fixture(t, "grouped-bar"), 0, 0); err == nil {
		t.Fatal("expected an error for a zero size")
	}
}
