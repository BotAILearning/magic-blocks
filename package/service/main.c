/* Minimal, single-process static server for the UGOS application sandbox. */
#define _POSIX_C_SOURCE 200809L
#include <arpa/inet.h>
#include <errno.h>
#include <fcntl.h>
#include <poll.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/socket.h>
#include <time.h>
#include <unistd.h>

struct asset {
    const char *path;
    const char *type;
    const unsigned char *body;
    size_t length;
};
#include "assets.h"

enum { CLIENTS = 32, HEADER_LIMIT = 8192, TIMEOUT = 10 };
struct connection {
    char request[HEADER_LIMIT + 1];
    size_t used;
    char header[320];
    size_t header_size, header_sent;
    const unsigned char *body;
    size_t size, sent;
    time_t deadline;
};
static struct connection clients[CLIENTS + 1];
static struct pollfd sockets[CLIENTS + 1];

static time_t now(void) {
    struct timespec t;
    if (clock_gettime(CLOCK_MONOTONIC, &t) < 0) { perror("clock"); exit(1); }
    return t.tv_sec;
}

static void finish(int i) {
    close(sockets[i].fd);
    sockets[i].fd = -1;
}

static void respond(int i, const char *status, const struct asset *asset, int head) {
    struct connection *c = &clients[i];
    size_t length = asset ? asset->length : 0;
    int n = snprintf(c->header, sizeof(c->header),
        "HTTP/1.1 %s\r\nContent-Type: %s\r\nContent-Length: %zu\r\n"
        "Cache-Control: no-cache\r\nX-Content-Type-Options: nosniff\r\n"
        "Referrer-Policy: no-referrer\r\n%sConnection: close\r\n\r\n",
        status, asset ? asset->type : "text/plain", length,
        status[0] == '4' && !strncmp(status, "405", 3) ? "Allow: GET, HEAD\r\n" : "");
    if (n < 0 || (size_t)n >= sizeof(c->header)) { finish(i); return; }
    c->header_size = (size_t)n;
    c->body = asset ? asset->body : NULL;
    c->size = head ? 0 : length;
    sockets[i].events = POLLOUT;
}

static void parse(int i) {
    char *line = clients[i].request;
    char *end = strstr(line, "\r\n");
    if (!end) { respond(i, "400 Bad Request", NULL, 0); return; }
    *end = 0;
    char *path = strchr(line, ' ');
    if (!path) { respond(i, "400 Bad Request", NULL, 0); return; }
    *path++ = 0;
    char *version = strchr(path, ' ');
    if (!version) { respond(i, "400 Bad Request", NULL, 0); return; }
    *version++ = 0;
    if (strcmp(version, "HTTP/1.1") && strcmp(version, "HTTP/1.0")) {
        respond(i, "400 Bad Request", NULL, 0); return;
    }
    int head = !strcmp(line, "HEAD");
    if (!head && strcmp(line, "GET")) { respond(i, "405 Method Not Allowed", NULL, 0); return; }
    char *query = strchr(path, '?');
    if (query) *query = 0;
    if (!strcmp(path, "/")) path = "/index.html";
    for (size_t a = 0; a < sizeof(assets) / sizeof(*assets); ++a) {
        if (!strcmp(path, assets[a].path)) { respond(i, "200 OK", &assets[a], head); return; }
    }
    respond(i, "404 Not Found", NULL, 0);
}

static void receive_request(int i) {
    struct connection *c = &clients[i];
    ssize_t n = recv(sockets[i].fd, c->request + c->used, HEADER_LIMIT - c->used, 0);
    if (n < 0 && (errno == EINTR || errno == EAGAIN || errno == EWOULDBLOCK)) return;
    if (n <= 0) { finish(i); return; }
    c->used += (size_t)n;
    c->request[c->used] = 0;
    if (strstr(c->request, "\r\n\r\n")) parse(i);
    else if (c->used == HEADER_LIMIT) respond(i, "431 Request Header Fields Too Large", NULL, 0);
}

static void send_reply(int i) {
    struct connection *c = &clients[i];
    int writing_header = c->header_sent < c->header_size;
    const void *bytes = writing_header ? (const void *)(c->header + c->header_sent)
                                      : (const void *)(c->body + c->sent);
    size_t length = writing_header ? c->header_size - c->header_sent : c->size - c->sent;
    ssize_t n = send(sockets[i].fd, bytes, length, MSG_NOSIGNAL);
    if (n < 0 && (errno == EINTR || errno == EAGAIN || errno == EWOULDBLOCK)) return;
    if (n <= 0) { finish(i); return; }
    if (writing_header) c->header_sent += (size_t)n;
    else c->sent += (size_t)n;
    if (c->header_sent == c->header_size && c->sent == c->size) finish(i);
}

static void accept_client(int listener, time_t current) {
    int fd = accept(listener, NULL, NULL);
    if (fd < 0) return;
    for (int i = 1; i <= CLIENTS; ++i) {
        if (sockets[i].fd != -1) continue;
        if (fcntl(fd, F_SETFL, O_NONBLOCK) < 0) break;
        memset(&clients[i], 0, sizeof(clients[i]));
        clients[i].deadline = current + TIMEOUT;
        sockets[i] = (struct pollfd){fd, POLLIN, 0};
        return;
    }
    close(fd);
}

int main(void) {
    const char *port_text = getenv("APP_HTTP_PORT");
    char *end = NULL;
    long port = port_text ? strtol(port_text, &end, 10) : 0;
    if (port < 1 || port > 65535 || !end || *end) {
        fputs("Invalid APP_HTTP_PORT\n", stderr); return 1;
    }
    int listener = socket(AF_INET, SOCK_STREAM, 0), reuse = 1;
    if (listener < 0) { perror("socket"); return 1; }
    struct sockaddr_in addr = {.sin_family = AF_INET, .sin_port = htons((unsigned short)port),
                               .sin_addr = {.s_addr = htonl(INADDR_ANY)}};
    if (setsockopt(listener, SOL_SOCKET, SO_REUSEADDR, &reuse, sizeof(reuse)) ||
        bind(listener, (struct sockaddr *)&addr, sizeof(addr)) || listen(listener, CLIENTS) ||
        fcntl(listener, F_SETFL, O_NONBLOCK) < 0) { perror("listen"); return 1; }
    sockets[0] = (struct pollfd){listener, POLLIN, 0};
    for (int i = 1; i <= CLIENTS; ++i) sockets[i].fd = -1;
    for (;;) {
        int timeout_ms = -1;
        time_t before_wait = now();
        for (int i = 1; i <= CLIENTS; ++i) {
            if (sockets[i].fd < 0) continue;
            time_t remaining = clients[i].deadline - before_wait;
            int ms = remaining > 0 ? (int)(remaining * 1000) : 0;
            if (timeout_ms < 0 || ms < timeout_ms) timeout_ms = ms;
        }
        int ready = poll(sockets, CLIENTS + 1, timeout_ms);
        if (ready < 0 && errno == EINTR) continue;
        if (ready < 0) { perror("poll"); return 1; }
        time_t current = now();
        for (int i = 1; i <= CLIENTS; ++i) {
            if (sockets[i].fd < 0) continue;
            short events = sockets[i].revents;
            if (current >= clients[i].deadline || events & (POLLERR | POLLNVAL)) finish(i);
            else if (events & POLLIN) receive_request(i);
            else if (events & POLLOUT) send_reply(i);
            else if (events & POLLHUP) finish(i);
        }
        if (sockets[0].revents & POLLIN) accept_client(listener, current);
    }
}
