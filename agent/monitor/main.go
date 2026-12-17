package main

import (
	"crypto/subtle"
	"encoding/json"
	"log"
	"net/http"
	"os"
	"runtime"
	"strconv"
	"strings"
	"syscall"
	"time"
)

type MetricsResponse struct {
	Hostname           string  `json:"hostname"`
	Platform           string  `json:"platform"`
	Arch               string  `json:"arch"`
	CPUCount           int     `json:"cpuCount"`
	CPUUsagePercent    float64 `json:"cpuUsagePercent"`
	MemoryTotalBytes   uint64  `json:"memoryTotalBytes"`
	MemoryUsedBytes    uint64  `json:"memoryUsedBytes"`
	MemoryUsagePercent float64 `json:"memoryUsagePercent"`
	DiskTotalBytes     uint64  `json:"diskTotalBytes"`
	DiskUsedBytes      uint64  `json:"diskUsedBytes"`
	DiskUsagePercent   float64 `json:"diskUsagePercent"`
	Source             string  `json:"source"`
}

func readProcStatCPU() (idle, total uint64) {
	data, err := os.ReadFile("/proc/stat")
	if err != nil {
		return 0, 0
	}
	for _, line := range strings.Split(string(data), "\n") {
		if strings.HasPrefix(line, "cpu ") {
			fields := strings.Fields(line)
			for i := 1; i < len(fields); i++ {
				v, _ := strconv.ParseUint(fields[i], 10, 64)
				total += v
				if i == 4 || i == 5 {
					idle += v
				}
			}
			return idle, total
		}
	}
	return 0, 0
}

func readMemInfo() (totalBytes, usedBytes uint64, pct float64) {
	data, err := os.ReadFile("/proc/meminfo")
	if err != nil {
		return 0, 0, 0
	}
	var memTotalKB, memAvailKB uint64
	for _, line := range strings.Split(string(data), "\n") {
		if strings.HasPrefix(line, "MemTotal:") {
			fields := strings.Fields(line)
			if len(fields) >= 2 {
				memTotalKB, _ = strconv.ParseUint(fields[1], 10, 64)
			}
		} else if strings.HasPrefix(line, "MemAvailable:") {
			fields := strings.Fields(line)
			if len(fields) >= 2 {
				memAvailKB, _ = strconv.ParseUint(fields[1], 10, 64)
			}
		}
	}
	totalBytes = memTotalKB * 1024
	availBytes := memAvailKB * 1024
	if totalBytes > availBytes {
		usedBytes = totalBytes - availBytes
	}
	if totalBytes > 0 {
		pct = float64(usedBytes) / float64(totalBytes) * 100.0
	}
	return totalBytes, usedBytes, pct
}

func main() {
	listenAddr := os.Getenv("MONITOR_LISTEN_ADDR")
	if listenAddr == "" {
		listenAddr = "127.0.0.1:9455"
	}
	token := os.Getenv("MONITOR_AGENT_TOKEN")

	mux := http.NewServeMux()
	mux.HandleFunc("/metrics", func(w http.ResponseWriter, r *http.Request) {
		if token != "" {
			expected := "Bearer " + token
			provided := r.Header.Get("Authorization")
			if subtle.ConstantTimeCompare([]byte(expected), []byte(provided)) != 1 {
				http.Error(w, "unauthorized", http.StatusUnauthorized)
				return
			}
		}

		i1, t1 := readProcStatCPU()
		time.Sleep(150 * time.Millisecond)
		i2, t2 := readProcStatCPU()

		var cpuPct float64
		if t2 > t1 {
			cpuPct = float64((t2-t1)-(i2-i1)) / float64(t2-t1) * 100.0
		}

		memTotal, memUsed, memPct := readMemInfo()

		var fs syscall.Statfs_t
		var diskTotal, diskUsed uint64
		var diskPct float64
		if err := syscall.Statfs("/", &fs); err == nil {
			diskTotal = fs.Blocks * uint64(fs.Bsize)
			diskAvail := fs.Bavail * uint64(fs.Bsize)
			if diskTotal > diskAvail {
				diskUsed = diskTotal - diskAvail
			}
			if diskTotal > 0 {
				diskPct = float64(diskUsed) / float64(diskTotal) * 100.0
			}
		}

		hostname, _ := os.Hostname()
		resp := MetricsResponse{
			Hostname:           hostname,
			Platform:           runtime.GOOS,
			Arch:               runtime.GOARCH,
			CPUCount:           runtime.NumCPU(),
			CPUUsagePercent:    float64(int(cpuPct*10)) / 10,
			MemoryTotalBytes:   memTotal,
			MemoryUsedBytes:    memUsed,
			MemoryUsagePercent: float64(int(memPct*10)) / 10,
			DiskTotalBytes:     diskTotal,
			DiskUsedBytes:      diskUsed,
			DiskUsagePercent:   float64(int(diskPct*10)) / 10,
			Source:             "go-agent",
		}

		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(resp)
	})

	log.Printf("DockPilot monitor agent listening on %s", listenAddr)
	log.Fatal(http.ListenAndServe(listenAddr, mux))
}
