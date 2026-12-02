variable "web_urls" {
  description = "Origins the pebbenote-web client (the web frontend) is served from, e.g. http://localhost:5173"
  type        = list(string)
}
