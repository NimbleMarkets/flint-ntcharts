package raster

import (
	"encoding/json"
	"errors"
	"os"
	"reflect"
	"strings"
	"testing"

	"github.com/go-analyze/charts"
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
	t.Run("rounds the fractional sizes flint 1.1 emits, never data", func(t *testing.T) {
		in := `{"xAxis":[{"axisLabel":{"fontSize":6.5}}],"grid":{"left":40.4},"series":[{"type":"line","symbolSize":2.6,"data":[[1.5,2.5]]}]}`
		got := decode(t, Sanitize([]byte(in)))
		if f := got["xAxis"].([]any)[0].(map[string]any)["axisLabel"].(map[string]any)["fontSize"]; f != float64(7) {
			t.Fatalf("fontSize = %v", f)
		}
		if l := got["grid"].(map[string]any)["left"]; l != float64(40) {
			t.Fatalf("grid.left = %v", l)
		}
		s := got["series"].([]any)[0].(map[string]any)
		if s["symbolSize"] != float64(3) {
			t.Fatalf("symbolSize = %v", s["symbolSize"])
		}
		if p := s["data"].([]any)[0].([]any); p[0] != 1.5 || p[1] != 2.5 {
			t.Fatalf("data = %v", p)
		}
		if _, err := Render([]byte(`{"xAxis":[{"type":"category","data":["a","b"],"axisLabel":{"fontSize":6.5}}],"yAxis":[{"type":"value"}],"series":[{"type":"bar","data":[3,5]}]}`), 320, 200); err != nil {
			t.Fatalf("Render: %v", err)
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
		"a time axis without series is left alone": {
			`{"xAxis":{"type":"time"},"yAxis":{"type":"value"},"series":[]}`, "xAxis", nil, nil},
	} {
		t.Run(name, func(t *testing.T) {
			a := axis(t, tc.in, tc.key)
			if a["min"] != tc.min || a["max"] != tc.max {
				t.Fatalf("min, max = %v, %v; want %v, %v", a["min"], a["max"], tc.min, tc.max)
			}
		})
	}
	t.Run("the x value axis of a scatter starts its continuous grid at zero too", func(t *testing.T) {
		in := `{"xAxis":{"type":"value"},"yAxis":{"type":"value"},"series":[{"type":"scatter","data":[[5,-2],[3,-4]]}]}`
		got := decode(t, Sanitize([]byte(in)))
		x, y := got["xAxis"].(map[string]any), got["yAxis"].(map[string]any)
		if x["type"] != "category" || x["data"].([]any)[0] != "0" || y["max"] != 0.0 {
			t.Fatalf("xAxis %v, yAxis %v", x, y)
		}
	})
}

// A time axis becomes continuous evenly-spaced category slots, dropping any
// ECharts time formatter go-analyze cannot evaluate while preserving explicit
// null gaps and wrapped points.
func TestSanitizeContinuousTimeAxisPreservesGapsAndPointShapes(t *testing.T) {
	in := `{"xAxis":{"type":"time","axisLabel":{"formatter":"{MMM} {dd}"}},"yAxis":{"type":"value"},"series":[` +
		`{"type":"line","name":"a","data":[{"value":["2026-01-01",10],"itemStyle":{"color":"red"}},["01/05/2026",999],["2026-01-05",50]]},` +
		`{"type":"line","name":"b","data":[["2026-01-01",2],["2026-01-03",null],["2026-01-05",6]]}]}`
	out := Sanitize([]byte(in))
	got := decode(t, out)
	x := got["xAxis"].(map[string]any)
	if x["type"] != "category" {
		t.Fatalf("xAxis %v", x)
	}
	if f, ok := x["axisLabel"].(map[string]any); ok && f["formatter"] != nil {
		t.Fatalf("time formatter kept: %v", f)
	}
	series := got["series"].([]any)
	a := series[0].(map[string]any)["data"].([]any)
	b := series[1].(map[string]any)["data"].([]any)
	if a[0] != 10.0 || a[len(a)-1] != 50.0 || a[len(a)/2] == nil {
		t.Fatalf("series a should bridge smoothly from 10 to 50 and drop unparseable date: start=%v mid=%v end=%v", a[0], a[len(a)/2], a[len(a)-1])
	}
	if b[len(b)/2] != nil {
		t.Fatalf("series b has an explicit null at midpoint, expected gap nil, got %v", b[len(b)/2])
	}
	if _, err := Render(out, 640, 400); err != nil {
		t.Fatalf("render continuous time lines with gaps: %v", err)
	}
}

// Off a continuous axis, a wrapped point is cut down to its numbers like a bare one.
func TestSanitizeWrappedPoints(t *testing.T) {
	in := `{"xAxis":{"type":"category","data":["Q1"]},"yAxis":{"type":"value"},"series":[{"type":"bar","data":[{"value":["Q1",2,"group"],"name":"p"}]}]}`
	got := decode(t, Sanitize([]byte(in)))
	item := got["series"].([]any)[0].(map[string]any)["data"].([]any)[0].(map[string]any)
	if want := []any{2.0}; !reflect.DeepEqual(item["value"], want) || item["name"] != "p" {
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

func TestSmallAxisValuesStayDistinct(t *testing.T) {
	seen := map[string]bool{}
	for i := 0; i <= 6; i++ {
		s := formatValue(0.002 * float64(i))
		if seen[s] {
			t.Fatalf("%v prints %q, as a smaller tick does", 0.002*float64(i), s)
		}
		seen[s] = true
	}
	for v, want := range map[float64]string{0.012: "0.012", -0.0085: "-0.0085", 0.25: "0.25", 1500: "1.5k", 12.345: "12.35"} {
		if got := formatValue(v); got != want {
			t.Errorf("formatValue(%v) = %q, want %q", v, got, want)
		}
	}
}

func TestSanitizeStacksTheLegendUnderTheTitle(t *testing.T) {
	var o map[string]any
	in := `{"title":{"text":"T","top":15,"textStyle":{"fontSize":18,"lineHeight":23}},"legend":{"right":10,"orient":"vertical"},"series":[]}`
	if err := json.Unmarshal(Sanitize([]byte(in)), &o); err != nil {
		t.Fatal(err)
	}
	title, legend := o["title"].(map[string]any), o["legend"].(map[string]any)
	if _, ok := title["top"]; ok {
		t.Fatalf("title keeps its offset: %v", title)
	}
	if legend["top"] != 35.0 || legend["orient"] != "horizontal" {
		t.Fatalf("legend = %v, want a row at top 35 (a title line and a gap)", legend)
	}
}

func TestSanitizeHidesALegendFlintDidNotAskFor(t *testing.T) {
	var o map[string]any
	in := `{"series":[{"type":"scatter","data":[[1,2]]},{"type":"line","name":"Trend","data":[[1,2]]}]}`
	if err := json.Unmarshal(Sanitize([]byte(in)), &o); err != nil {
		t.Fatal(err)
	}
	if lg, _ := o["legend"].(map[string]any); lg["show"] != false {
		t.Fatalf("legend = %v, want hidden", o["legend"])
	}
}

func TestBreatheRoundsPinnedValueAxes(t *testing.T) {
	lo, hi := 3062.0, 6088.0
	negPad, posMax := -1.2, 43.0
	opt := charts.ChartOption{
		YAxis: []charts.YAxisOption{
			{Min: &lo, Max: &hi},
			{},
			{Min: &negPad, Max: &posMax},
		},
		SeriesList: charts.GenericSeriesList{
			{YAxisIndex: 2, Values: []float64{6.5, 42.1}},
		},
		XAxis: charts.XAxisOption{
			Labels: []string{"2026-01-05", "2026-01-06", "2026-01-07", "2026-01-08", "2026-01-09", "2026-01-12", "2026-01-13"},
		},
	}
	breathe(&opt, 640)
	pinned, free, clamped := opt.YAxis[0], opt.YAxis[1], opt.YAxis[2]
	if *pinned.Min != 3000 || *pinned.Max != 7000 || pinned.LabelCount != 5 {
		t.Fatalf("pinned axis = %v..%v with %d labels, want 3000..7000 every 1000", *pinned.Min, *pinned.Max, pinned.LabelCount)
	}
	if *clamped.Min != 0 || *clamped.Max != 50 {
		t.Fatalf("positive series with negative fitted padding = %v..%v, want 0..50", *clamped.Min, *clamped.Max)
	}
	if free.LabelCountAdjustment >= 0 {
		t.Fatalf("a free axis should ask for fewer labels, got %d", free.LabelCountAdjustment)
	}
	if opt.XAxis.LabelCount != 2 {
		t.Fatalf("7 wide date labels XAxis.LabelCount = %d, want 2 (prints start, middle, end without right-edge collision)", opt.XAxis.LabelCount)
	}
	if opt.Padding.Top == 0 || opt.Padding.Right <= opt.Padding.Left {
		t.Fatalf("padding = %+v", opt.Padding)
	}
}

func TestSanitizeKeepsABottomLegendAtTheBottom(t *testing.T) {
	var o map[string]any
	in := `{"title":{"text":"T","top":15},"legend":{"bottom":0,"left":"center"},"series":[]}`
	if err := json.Unmarshal(Sanitize([]byte(in)), &o); err != nil {
		t.Fatal(err)
	}
	if lg := o["legend"].(map[string]any); lg["top"] != "bottom" {
		t.Fatalf("legend = %v, want top: bottom (go-analyze ignores bottom)", lg)
	}
	if o["title"].(map[string]any)["top"] != 15.0 {
		t.Fatal("a title over a bottom legend keeps its place")
	}
}

func TestRejectMisleadingRaster(t *testing.T) {
	line := []byte(`{"xAxis":{"type":"time"},"yAxis":{"type":"value"},"series":[{"type":"line","data":[[1,2],[2,1]]}]}`)
	for name, doc := range map[string]string{
		"bump":             `{"chart_spec":{"chartType":"Bump Chart"}}`,
		"bump-shorthand":   `{"chart_spec":{"chartType":"Bump Chart","encodings":{"x":"Games","y":"Rank","color":"Country"}}}`,
		"bump-transformed": `{"chart_spec":{"chartType":"Line Chart","chartProperties":{"transform":{"chartType":"Bump Chart"}},"encodings":{"x":"Games","y":"Rank","color":"Country"}}}`,
		"reverse-y-mixed":  `{"chart_spec":{"chartType":"Line Chart","encodings":{"x":"Games","y":{"field":"Rank","reverse":true}}}}`,
		"reverse-x-mixed":  `{"chart_spec":{"chartType":"Line Chart","encodings":{"x":{"field":"Rank","reverse":true},"y":"Games"}}}`,
	} {
		if _, err := RenderFlint([]byte(doc), line, 640, 360); !errors.Is(err, ErrUnsupported) {
			t.Fatalf("%s: got %v, want ErrUnsupported", name, err)
		}
	}
	gantt := []byte(`{"yAxis":{"type":"category"},"series":[{"type":"bar","stack":"gantt","data":[1704067200000]}]}`)
	if _, err := Render(gantt, 640, 360); !errors.Is(err, ErrUnsupported) {
		t.Fatalf("gantt: %v", err)
	}
	invY := []byte(`{"xAxis":{"type":"category","data":["A","B"]},"yAxis":{"type":"value","inverse":true},"series":[{"type":"line","data":[1,2]}]}`)
	if _, err := Render(invY, 640, 360); !errors.Is(err, ErrUnsupported) {
		t.Fatalf("inverted value yAxis: %v", err)
	}
}
