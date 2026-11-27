variable "project" {
  type    = string
  default = "gqlapp"
}

variable "environment" {
  type = string
  validation {
    condition     = contains(["staging", "production"], var.environment)
    error_message = "environment must be staging or production (matches the GitHub Environment names)."
  }
}

variable "region" {
  type    = string
  default = "ap-south-1"
}

variable "github_repo" {
  type        = string
  description = "owner/repo that is allowed to assume the deploy role via OIDC"
}

variable "create_github_oidc_provider" {
  type        = bool
  default     = true
  description = "Set false if the GitHub OIDC provider already exists in this AWS account (e.g. second environment)"
}

variable "alarm_email" {
  type        = string
  description = "Email that receives CloudWatch alarm notifications (confirm the SNS subscription)"
}

variable "vpc_cidr" {
  type    = string
  default = "10.20.0.0/16"
}

variable "single_nat_gateway" {
  type        = bool
  default     = true
  description = "true = one NAT (cheap, demo). false = one per AZ (production HA)."
}

variable "db_instance_class" {
  type    = string
  default = "db.t4g.micro"
}

variable "db_allocated_storage" {
  type    = number
  default = 20
}

variable "db_max_allocated_storage" {
  type    = number
  default = 50
}

variable "db_multi_az" {
  type    = bool
  default = false
}

variable "db_backup_retention_days" {
  type    = number
  default = 7
}

variable "db_deletion_protection" {
  type    = bool
  default = false
}

variable "db_skip_final_snapshot" {
  type    = bool
  default = true
}

variable "enable_dr_backup_replication" {
  type        = bool
  default     = false
  description = "Replicate automated RDS backups to dr_region (disaster recovery)"
}

variable "dr_region" {
  type    = string
  default = "ap-southeast-1"
}

variable "fargate_cpu" {
  type    = number
  default = 256
}

variable "fargate_memory" {
  type    = number
  default = 512
}

variable "fargate_min_tasks" {
  type    = number
  default = 1
}

variable "fargate_max_tasks" {
  type    = number
  default = 4
}

variable "fargate_image_tag" {
  type        = string
  default     = "bootstrap"
  description = "Initial image tag. CI/CD registers new task definition revisions afterwards."
}

variable "log_retention_days" {
  type    = number
  default = 14
}

variable "github_repo_subject" {
  type        = string
  default     = ""
  description = "Optional ID-based repo form GitHub puts in the OIDC sub claim, e.g. owner@123/repo@456"
}