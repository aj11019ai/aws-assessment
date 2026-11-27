# ======================= Alerts (CloudWatch -> SNS -> email) =======================
resource "aws_sns_topic" "alarms" {
  name = "${local.name}-alarms"
}

resource "aws_sns_topic_subscription" "email" {
  topic_arn = aws_sns_topic.alarms.arn
  protocol  = "email"
  endpoint  = var.alarm_email
}

data "aws_iam_policy_document" "sns" {
  statement {
    actions   = ["sns:Publish"]
    resources = [aws_sns_topic.alarms.arn]
    principals {
      type        = "Service"
      identifiers = ["cloudwatch.amazonaws.com"]
    }
    condition {
      test     = "StringEquals"
      variable = "AWS:SourceAccount"
      values   = [local.account_id]
    }
  }
}

resource "aws_sns_topic_policy" "alarms" {
  arn    = aws_sns_topic.alarms.arn
  policy = data.aws_iam_policy_document.sns.json
}

# Fargate, ALB and RDS alarms (Lambda and API alarms live in backend-lambda/template.yaml)
locals {
  ecs_dims = { ClusterName = aws_ecs_cluster.main.name, ServiceName = aws_ecs_service.graphql.name }
  alb_dims = { LoadBalancer = aws_lb.internal.arn_suffix, TargetGroup = aws_lb_target_group.graphql.arn_suffix }
  rds_dims = { DBInstanceIdentifier = aws_db_instance.main.identifier }

  alarms = {
    ecs-cpu-high     = { ns = "AWS/ECS", metric = "CPUUtilization", stat = "Average", op = "GreaterThanThreshold", threshold = 80, period = 60, eval = 3, dims = local.ecs_dims, missing = "notBreaching", desc = "Fargate CPU above 80%" }
    ecs-memory-high  = { ns = "AWS/ECS", metric = "MemoryUtilization", stat = "Average", op = "GreaterThanThreshold", threshold = 80, period = 60, eval = 3, dims = local.ecs_dims, missing = "notBreaching", desc = "Fargate memory above 80%" }
    alb-target-5xx   = { ns = "AWS/ApplicationELB", metric = "HTTPCode_Target_5XX_Count", stat = "Sum", op = "GreaterThanThreshold", threshold = 5, period = 300, eval = 1, dims = local.alb_dims, missing = "notBreaching", desc = "Private GraphQL returning 5xx" }
    alb-no-healthy   = { ns = "AWS/ApplicationELB", metric = "HealthyHostCount", stat = "Minimum", op = "LessThanThreshold", threshold = 1, period = 60, eval = 2, dims = local.alb_dims, missing = "breaching", desc = "No healthy Fargate tasks" }
    alb-latency-high = { ns = "AWS/ApplicationELB", metric = "TargetResponseTime", stat = "Average", op = "GreaterThanThreshold", threshold = 1, period = 60, eval = 5, dims = local.alb_dims, missing = "notBreaching", desc = "Private GraphQL latency above 1s" }
    rds-cpu-high     = { ns = "AWS/RDS", metric = "CPUUtilization", stat = "Average", op = "GreaterThanThreshold", threshold = 80, period = 300, eval = 3, dims = local.rds_dims, missing = "notBreaching", desc = "RDS CPU above 80%" }
    rds-connections  = { ns = "AWS/RDS", metric = "DatabaseConnections", stat = "Maximum", op = "GreaterThanThreshold", threshold = 60, period = 60, eval = 3, dims = local.rds_dims, missing = "notBreaching", desc = "RDS connections high (t4g.micro supports roughly 80-110)" }
    rds-storage-low  = { ns = "AWS/RDS", metric = "FreeStorageSpace", stat = "Minimum", op = "LessThanThreshold", threshold = 3000000000, period = 300, eval = 1, dims = local.rds_dims, missing = "notBreaching", desc = "RDS free storage below 3 GB" }
    rds-memory-low   = { ns = "AWS/RDS", metric = "FreeableMemory", stat = "Minimum", op = "LessThanThreshold", threshold = 100000000, period = 300, eval = 3, dims = local.rds_dims, missing = "notBreaching", desc = "RDS freeable memory below 100 MB" }
  }
}

resource "aws_cloudwatch_metric_alarm" "this" {
  for_each            = local.alarms
  alarm_name          = "${local.name}-${each.key}"
  alarm_description   = each.value.desc
  namespace           = each.value.ns
  metric_name         = each.value.metric
  statistic           = each.value.stat
  comparison_operator = each.value.op
  threshold           = each.value.threshold
  period              = each.value.period
  evaluation_periods  = each.value.eval
  dimensions          = each.value.dims
  treat_missing_data  = each.value.missing
  alarm_actions       = [aws_sns_topic.alarms.arn]
  ok_actions          = [aws_sns_topic.alarms.arn]
}

# ======================= GitHub Actions -> AWS (OIDC, no access keys) =======================
resource "aws_iam_openid_connect_provider" "github" {
  count           = var.create_github_oidc_provider ? 1 : 0
  url             = "https://token.actions.githubusercontent.com"
  client_id_list  = ["sts.amazonaws.com"]
  thumbprint_list = ["6938fd4d98bab03faadb97b34396831e3780aea1"]
}

data "aws_iam_openid_connect_provider" "github" {
  count = var.create_github_oidc_provider ? 0 : 1
  url   = "https://token.actions.githubusercontent.com"
}

locals {
  oidc_arn = var.create_github_oidc_provider ? aws_iam_openid_connect_provider.github[0].arn : data.aws_iam_openid_connect_provider.github[0].arn
  p        = local.partition
  r        = var.region
  a        = local.account_id
}

# Only the matching GitHub Environment of YOUR repository can assume this role
data "aws_iam_policy_document" "github_trust" {
  statement {
    actions = ["sts:AssumeRoleWithWebIdentity"]
    principals {
      type        = "Federated"
      identifiers = [local.oidc_arn]
    }
    condition {
      test     = "StringEquals"
      variable = "token.actions.githubusercontent.com:aud"
      values   = ["sts.amazonaws.com"]
    }
    condition {
      test     = "StringEquals"
      variable = "token.actions.githubusercontent.com:sub"
      values = compact([
        "repo:${var.github_repo}:environment:${var.environment}",
        var.github_repo_subject != "" ? "repo:${var.github_repo_subject}:environment:${var.environment}" : "",
      ])
    }
  }
}

resource "aws_iam_role" "github_deploy" {
  name                 = "${local.name}-github-deploy"
  assume_role_policy   = data.aws_iam_policy_document.github_trust.json
  max_session_duration = 3600
}

# One deploy role, scoped to this environment's resources (names start with "<project>-<environment>")
data "aws_iam_policy_document" "github_deploy" {
  # --- frontend ---
  statement {
    actions   = ["s3:ListBucket", "s3:GetBucketLocation"]
    resources = [aws_s3_bucket.site.arn, aws_s3_bucket.sam.arn]
  }
  statement {
    actions   = ["s3:PutObject", "s3:GetObject", "s3:DeleteObject"]
    resources = ["${aws_s3_bucket.site.arn}/*", "${aws_s3_bucket.sam.arn}/*"]
  }
  statement {
    actions   = ["cloudfront:CreateInvalidation", "cloudfront:GetInvalidation"]
    resources = [aws_cloudfront_distribution.site.arn]
  }

  # --- Fargate image + service ---
  statement {
    actions   = ["ecr:GetAuthorizationToken", "ecs:DescribeTaskDefinition", "ecs:RegisterTaskDefinition"]
    resources = ["*"]
  }
  statement {
    actions = [
      "ecr:BatchCheckLayerAvailability", "ecr:InitiateLayerUpload", "ecr:UploadLayerPart",
      "ecr:CompleteLayerUpload", "ecr:PutImage", "ecr:BatchGetImage", "ecr:GetDownloadUrlForLayer"
    ]
    resources = [aws_ecr_repository.graphql.arn]
  }
  statement {
    actions   = ["ecs:DescribeServices", "ecs:UpdateService"]
    resources = [aws_ecs_service.graphql.id]
  }
  statement {
    actions   = ["iam:PassRole"]
    resources = [aws_iam_role.ecs_execution.arn, aws_iam_role.ecs_task.arn]
    condition {
      test     = "StringEquals"
      variable = "iam:PassedToService"
      values   = ["ecs-tasks.amazonaws.com"]
    }
  }

  # --- SAM / CloudFormation stack "<name>-api" (Lambda, API Gateway, DynamoDB, alarms, CodeDeploy) ---
  statement {
    actions = [
      "cloudformation:CreateChangeSet", "cloudformation:DescribeChangeSet", "cloudformation:ExecuteChangeSet",
      "cloudformation:DeleteChangeSet", "cloudformation:DescribeStacks", "cloudformation:DescribeStackEvents",
      "cloudformation:GetTemplate", "cloudformation:GetTemplateSummary"
    ]
    resources = [
      "arn:${local.p}:cloudformation:${local.r}:${local.a}:stack/${local.name}-api/*",
      "arn:${local.p}:cloudformation:${local.r}:${local.a}:changeSet/*/*",
      "arn:${local.p}:cloudformation:${local.r}:aws:transform/Serverless-2016-10-31"
    ]
  }
  statement {
    actions   = ["lambda:*"]
    resources = ["arn:${local.p}:lambda:${local.r}:${local.a}:function:${local.name}-*"]
  }
  statement {
    sid = "StackOwnedRoles"
    actions = [
      "iam:CreateRole", "iam:DeleteRole", "iam:GetRole", "iam:PassRole", "iam:TagRole", "iam:UntagRole",
      "iam:PutRolePolicy", "iam:DeleteRolePolicy", "iam:GetRolePolicy",
      "iam:AttachRolePolicy", "iam:DetachRolePolicy"
    ]
    resources = ["arn:${local.p}:iam::${local.a}:role/${local.name}-api-*"]
  }
  statement {
    sid       = "OnlyBasicManagedPolicies"
    effect    = "Deny"
    actions   = ["iam:AttachRolePolicy"]
    resources = ["arn:${local.p}:iam::${local.a}:role/${local.name}-api-*"]
    condition {
      test     = "ArnNotEquals"
      variable = "iam:PolicyARN"
      values = [
        "arn:${local.p}:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole",
        "arn:${local.p}:iam::aws:policy/service-role/AWSLambdaVPCAccessExecutionRole",
        "arn:${local.p}:iam::aws:policy/service-role/AWSCodeDeployRoleForLambda"
      ]
    }
  }
  statement {
    actions   = ["apigateway:GET", "apigateway:POST", "apigateway:PUT", "apigateway:PATCH", "apigateway:DELETE", "apigateway:TagResource"]
    resources = ["arn:${local.p}:apigateway:${local.r}::/apis", "arn:${local.p}:apigateway:${local.r}::/apis/*", "arn:${local.p}:apigateway:${local.r}::/tags/*"]
  }
  statement {
    actions = [
      "dynamodb:CreateTable", "dynamodb:DeleteTable", "dynamodb:DescribeTable", "dynamodb:UpdateTable",
      "dynamodb:DescribeTimeToLive", "dynamodb:UpdateTimeToLive", "dynamodb:DescribeContinuousBackups",
      "dynamodb:TagResource", "dynamodb:ListTagsOfResource"
    ]
    resources = ["arn:${local.p}:dynamodb:${local.r}:${local.a}:table/${local.name}-*"]
  }
  statement {
    actions   = ["logs:CreateLogGroup", "logs:DeleteLogGroup", "logs:PutRetentionPolicy", "logs:TagResource", "logs:ListTagsForResource"]
    resources = ["arn:${local.p}:logs:${local.r}:${local.a}:log-group:*${local.name}*"]
  }
  statement {
    actions   = ["logs:DescribeLogGroups", "logs:CreateLogDelivery", "logs:GetLogDelivery", "logs:UpdateLogDelivery", "logs:DeleteLogDelivery", "logs:ListLogDeliveries", "logs:PutResourcePolicy", "logs:DescribeResourcePolicies"]
    resources = ["*"]
  }
  statement {
    actions   = ["cloudwatch:PutMetricAlarm", "cloudwatch:DeleteAlarms", "cloudwatch:DescribeAlarms", "cloudwatch:TagResource", "cloudwatch:ListTagsForResource"]
    resources = ["arn:${local.p}:cloudwatch:${local.r}:${local.a}:alarm:${local.name}-*"]
  }
  statement {
    actions = ["codedeploy:*"]
    resources = [
      "arn:${local.p}:codedeploy:${local.r}:${local.a}:application:${local.name}-api-*",
      "arn:${local.p}:codedeploy:${local.r}:${local.a}:deploymentgroup:${local.name}-api-*/*",
      "arn:${local.p}:codedeploy:${local.r}:${local.a}:deploymentconfig:*"
    ]
  }
  statement {
    actions   = ["ec2:DescribeSubnets", "ec2:DescribeSecurityGroups", "ec2:DescribeVpcs"]
    resources = ["*"]
  }
}

resource "aws_iam_role_policy" "github_deploy" {
  name   = "deploy"
  role   = aws_iam_role.github_deploy.id
  policy = data.aws_iam_policy_document.github_deploy.json
}

# ======================= Outputs =======================
output "site_url" {
  value = "https://${aws_cloudfront_distribution.site.domain_name}"
}

# Paste this JSON as the DEPLOY_CONFIG variable of the matching GitHub Environment.
# Nothing in it is secret (IDs and ARNs only).
output "deploy_config" {
  value = {
    project            = var.project
    environment        = var.environment
    region             = var.region
    role_arn           = aws_iam_role.github_deploy.arn
    sam_bucket         = aws_s3_bucket.sam.id
    private_subnet_a   = aws_subnet.private[0].id
    private_subnet_b   = aws_subnet.private[1].id
    lambda_sg_id       = aws_security_group.lambda.id
    db_host            = aws_db_instance.main.address
    db_port            = aws_db_instance.main.port
    db_name            = aws_db_instance.main.db_name
    db_secret_arn      = aws_db_instance.main.master_user_secret[0].secret_arn
    fargate_url        = "http://${aws_lb.internal.dns_name}"
    site_url           = "https://${aws_cloudfront_distribution.site.domain_name}"
    site_bucket        = aws_s3_bucket.site.id
    distribution_id    = aws_cloudfront_distribution.site.id
    ecr_repository_url = aws_ecr_repository.graphql.repository_url
    ecs_cluster        = aws_ecs_cluster.main.name
    ecs_service        = aws_ecs_service.graphql.name
    ecs_task_family    = aws_ecs_task_definition.graphql.family
    alarm_topic_arn    = aws_sns_topic.alarms.arn
  }
}
