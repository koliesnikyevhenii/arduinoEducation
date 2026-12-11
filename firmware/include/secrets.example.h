// Copy this file to include/secrets.h (git-ignored) and fill in your values.
// Both the robot and the camera firmware read their credentials from here.
#pragma once

// 2.4 GHz Wi-Fi network (the ESP32 has no 5 GHz radio).
#define WIFI_SSID "your-wifi"
#define WIFI_PASS "your-wifi-password"

// RabbitMQ with the MQTT plugin (docker compose, port 1883).
// The broker IP is the LAN address of the PC running docker — NOT localhost.
#define MQTT_BROKER_IP "192.168.0.10"
// Not guest/guest: RabbitMQ only lets guest in from localhost.
// Create the user in the management UI (http://localhost:15672 -> Admin).
#define MQTT_USERNAME "esp"
#define MQTT_PASSWORD "change-me"
